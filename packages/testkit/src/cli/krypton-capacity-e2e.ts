// Krypton fork, October 2026: real end-to-end check of computer capacity controls.
//
// Starts infra/compose/docker-compose.krypton-capacity-e2e.yml as compose project kcap-e2e
// (Postgres + the real supervisor + the real computer image), drives it through the real
// adapters (provisionComputer, sleepComputerIfIdle, DockerSandboxProvider), prints a JSON
// report, then stops and removes the project and every computer it created.
//
//   KCAP_SUPERVISOR_IMAGE=... KCAP_COMPUTER_IMAGE=... pnpm exec tsx \
//     packages/testkit/src/cli/krypton-capacity-e2e.ts --mode=candidate|baseline
//
// The background job runner is the only stand-in: jobs are kept by their replace key, and the
// harness calls sleepComputerIfIdle when a computer.sleep job falls due, as the worker would.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import type {
  AdapterContext,
  BackgroundJob,
  ComputerRef,
  JobPublisher,
  PageBrowserCommand,
  SandboxProvider,
} from "@krypton/adapter-kit";
import {
  DockerSandboxProvider,
  LocalAgentHomeStore,
  provisionComputer,
  scheduleComputerSleep,
  sleepComputerIfIdle,
} from "@krypton/adapters";
import { screenLeaseId } from "@krypton/core/node/screen-lease";
import type { PrismaClient, ThreadEvents } from "@krypton/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@krypton/db";

const { values } = parseArgs({
  options: {
    mode: { type: "string", default: "candidate" },
    keep: { type: "boolean", default: false },
    only: { type: "string", default: "" },
  },
});
const candidate = values.mode === "candidate";
const only = new Set(values.only ? values.only.split(",") : []);
const want = (name: string) => only.size === 0 || only.has(name);
const root = path.resolve(import.meta.dirname, "../../../..");
const composeFile = path.join(root, "infra/compose/docker-compose.krypton-capacity-e2e.yml");
const SUPERVISOR = `http://127.0.0.1:${process.env.KCAP_SUPERVISOR_PORT ?? "17091"}`;
const TOKEN = "kcap-e2e-supervisor-token-32-characters";
const DATABASE_URL = `postgres://krypton:krypton-e2e@127.0.0.1:${process.env.KCAP_PG_PORT ?? "15432"}/krypton`;
const report: Record<string, unknown> = { mode: values.mode, scenarios: {} };
const scenarios = report.scenarios as Record<string, unknown>;

function sh(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
    // pnpm is a .cmd shim on Windows.
    shell: cmd === "pnpm" && process.platform === "win32",
  });
}
/**
 * Computers this harness started sit on its own project network, including any whose start
 * response was lost. Remove exactly those, so the project network and volume can go too.
 */
function removeOwnComputers() {
  const ids = sh("docker", [
    "ps",
    "-aq",
    "--filter",
    "network=kcap-e2e_default",
    "--filter",
    "label=krypton.managed=true",
  ])
    .split(/\s+/)
    .filter(Boolean);
  for (const id of ids) {
    try {
      sh("docker", ["rm", "-f", id]);
    } catch {}
  }
}

function compose(args: string[], env: NodeJS.ProcessEnv) {
  return sh("docker", ["compose", "-f", composeFile, ...args], env);
}
const now = () => performance.now();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.floor(s.length / 2)]! * 10) / 10;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Keeps the newest job per replace key, like graphile's job_key replacement. */
class Jobs {
  readonly pending = new Map<string, BackgroundJob>();
  publisher: JobPublisher = {
    enqueue: async (job: BackgroundJob) => {
      const key = job.replaceKey ?? randomUUID();
      if (job.keepExisting && this.pending.has(key)) return;
      this.pending.set(key, job);
    },
    cancel: async () => undefined,
    close: async () => undefined,
  } as unknown as JobPublisher;
  sleepDue(computerId: string) {
    const job = this.pending.get(`computer.sleep:${computerId}`);
    return job?.availableAt ? job.availableAt.getTime() : undefined;
  }
}

/** The harness host is Windows; the supervisor's data directory is /data in its container. */
class MappedDocker extends DockerSandboxProvider {
  override provision(request: { botId: string; homePath: string }, context: AdapterContext) {
    return super.provision({ ...request, homePath: `/data/homes/${request.botId}` }, context);
  }
}

async function main() {
  // Throwaway values for this disposable database only.
  process.env.ENCRYPTION_KEY ??= "kcap-e2e-encryption-key-32-characters-long";
  process.env.BETTER_AUTH_SECRET ??= "kcap-e2e-auth-secret-32-characters-long";
  const env = {
    ...process.env,
    KCAP_SUPERVISOR_IMAGE: process.env.KCAP_SUPERVISOR_IMAGE,
    KCAP_COMPUTER_IMAGE: process.env.KCAP_COMPUTER_IMAGE,
    KRYPTON_COMPUTER_MEMORY: "2g",
    KRYPTON_COMPUTER_MEMORY_BUDGET: candidate ? "3g" : "0",
    KRYPTON_COMPUTER_DISK: candidate ? "1g" : "",
    KRYPTON_BROWSER_MAX_TABS: "5",
  };
  removeOwnComputers();
  compose(["down", "-v", "--remove-orphans"], env);
  compose(["up", "-d", "--wait", "postgres", "supervisor"], env);
  const dataDir = await mkdtemp(path.join(tmpdir(), "kcap-e2e-"));
  const stamp = `kcap${Date.now().toString(36)}`;
  const owners = new Map<string, Record<string, string>>();
  try {
    for (let i = 0; i < 60; i += 1) {
      if (
        await fetch(`${SUPERVISOR}/health`).then(
          (r) => r.ok,
          () => false,
        )
      )
        break;
      await sleep(1000);
    }
    sh("pnpm", ["--filter", "@krypton/db", "exec", "prisma", "migrate", "deploy"], {
      ...process.env,
      DATABASE_URL,
    });
    const db = createDb(DATABASE_URL);
    const system = asSystem(db.prisma) as PrismaClient;
    const jobs = new Jobs();
    const sandbox: SandboxProvider = new MappedDocker(SUPERVISOR, TOKEN);
    const deps = {
      prisma: db.prisma,
      sandbox,
      home: new LocalAgentHomeStore(dataDir),
      jobs: jobs.publisher,
      events: { append: async () => ({}) } as unknown as ThreadEvents,
      dataDir,
    };

    let workspaces = 0;
    async function workspace() {
      workspaces += 1;
      const identity = await runAsSystem("kcap e2e", () =>
        provisionMessagingIdentity(
          db.prisma,
          { provider: "email", address: `${stamp}-${workspaces}@example.test` },
        ),
      );
      const bot = await system.bot.findUniqueOrThrow({
        where: { id: identity.botId },
        select: { computerId: true },
      });
      if (!bot.computerId) throw new Error("bot has no computer");
      const ids = {
        userId: identity.userId,
        spaceId: identity.spaceId,
        botId: identity.botId,
        threadId: identity.threadId,
      };
      const computer = await system.computer.update({
        where: { id: bot.computerId },
        data: { kind: "docker" },
      });
      const id = computer.id;
      compose(
        [
          "exec",
          "-T",
          "supervisor",
          "sh",
          "-c",
          `mkdir -p /data/homes/${computer.homeKey} && chown 1000:1000 /data/homes/${computer.homeKey}`,
        ],
        env,
      );
      /** A run holding this workspace's computer, as a task the bot is executing. */
      const startRun = async () => {
        const task = await system.task.create({
          data: { ...ids, prompt: "kcap", status: "running" } as never,
        });
        return system.run.create({
          data: { ...ids, taskId: task.id, trigger: "user", status: "running" } as never,
        });
      };
      const context = (extra: Partial<AdapterContext> = {}): AdapterContext => ({
        operationId: "kcap-e2e",
        traceId: "kcap-e2e",
        spaceId: identity.spaceId,
        userId: identity.userId,
        signal: new AbortController().signal,
        ...extra,
      });
      const boot = async () => {
        const started = now();
        const ref = await runAsSystem("kcap e2e", () =>
          provisionComputer(deps, computer.id, context(), "bot"),
        );
        owners.set(ref.id, {
          "x-krypton-bot-id": computer.homeKey,
          "x-krypton-space-id": computer.spaceId,
        });
        // As the executor's lazy boot does right after provisioning.
        scheduleComputerSleep(deps.jobs, computer.id);
        return { ref, ms: Math.round(now() - started) };
      };
      return { id, botId: identity.botId, computer, context, boot, startRun };
    }
    async function exec(ref: ComputerRef, ctx: AdapterContext, argv: string[]) {
      let out = "";
      let code = -1;
      for await (const event of sandbox.execute(ref, { argv, timeoutMs: 240_000 }, ctx)) {
        if (event.type === "stdout") out += event.data;
        if (event.type === "exit") code = event.code;
      }
      return { out, code };
    }
    const docker = (args: string[]) => sh("docker", args).trim();
    const memoryMiB = (ref: ComputerRef) => {
      // docker stats: "512.3MiB / 2GiB"
      const used = docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", ref.id]).split(
        "/",
      )[0]!;
      const unit = used.match(/[KMG]i?B/)?.[0] ?? "MiB";
      const scale = unit.startsWith("G") ? 1024 : unit.startsWith("K") ? 1 / 1024 : 1;
      const cg = Number.parseFloat(used) * scale * 1048576;
      const rss = docker([
        "exec",
        ref.id,
        "sh",
        "-c",
        "ps -eo rss=,comm= | awk '$2 ~ /chrom/ {s+=$1} END {print s+0}'",
      ]);
      return {
        containerMiB: Math.round(cg / 1048576),
        chromiumRssMiB: Math.round(Number(rss) / 1024),
      };
    };
    const state = async (id: string) =>
      (await system.computer.findUnique({ where: { id }, select: { state: true } }))?.state;

    // ---- latency and boot baseline (both modes) ----
    const a = await workspace();
    const first = await a.boot();
    const execMs: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      const t = now();
      await exec(first.ref, a.context(), ["true"]);
      execMs.push(now() - t);
      await sleep(200);
    }
    await exec(first.ref, a.context(), ["sh", "-c", "echo keep-me > ~/kcap-marker.txt"]);
    scenarios.latency = { coldBootMs: first.ms, execMedianMs: median(execMs) };

    // ---- tabs + chromium memory (both modes; hygiene only acts in candidate) ----
    if (want("tabs")) {
      let browserErrors = 0;
      const browse = async (ref: ComputerRef, command: PageBrowserCommand, c: AdapterContext) => {
        const result = (await sandbox.pageBrowser!(ref, command, c)) as { ok?: boolean };
        if (result.ok === false) browserErrors += 1;
        return result;
      };
      const run = randomUUID();
      const ctx = a.context({ botId: a.botId, screenLeaseId: screenLeaseId(run, 1) });
      const snapMs: number[] = [];
      for (let i = 0; i < 10; i += 1) {
        const t = now();
        await browse(first.ref, { command: "snapshot" }, ctx);
        snapMs.push(now() - t);
        await sleep(1000);
      }
      const port = docker([
        "exec",
        first.ref.id,
        "sh",
        "-c",
        "for p in 9222 9223 9224; do curl -sf http://127.0.0.1:$p/json/version >/dev/null && echo $p && break; done",
      ]);
      const list = () =>
        JSON.parse(
          docker(["exec", first.ref.id, "curl", "-s", `http://127.0.0.1:${port}/json/list`]),
        ).filter((t: { type: string }) => t.type === "page") as Array<{ id: string; url: string }>;
      await sandbox.releaseScreen!(first.ref, { ...ctx, keepScreenWarm: true });
      const userTab = JSON.parse(
        docker([
          "exec",
          first.ref.id,
          "curl",
          "-s",
          "-X",
          "PUT",
          `http://127.0.0.1:${port}/json/new?https://example.org/user`,
        ]),
      ).id as string;
      const ctx2 = a.context({ botId: a.botId, screenLeaseId: screenLeaseId(randomUUID(), 2) });
      await browse(first.ref, { command: "snapshot" }, ctx2);
      await sleep(3000);
      const before = memoryMiB(first.ref);
      const opened: string[] = [];
      for (let i = 0; i < 8; i += 1) {
        // What open_path does (krypton-browser opens a tab through /json/new), then a page call.
        opened.push(
          JSON.parse(
            docker([
              "exec",
              first.ref.id,
              "curl",
              "-s",
              "-X",
              "PUT",
              `http://127.0.0.1:${port}/json/new?https://en.wikipedia.org/wiki/Special:Random?tab=${i}`,
            ]),
          ).id,
        );
        await browse(
          first.ref,
          { command: "navigate", url: `https://en.wikipedia.org/wiki/Special:Random?n=${i}` },
          ctx2,
        );
        await sleep(1500);
      }
      await sleep(3000);
      const duringTask = list();
      const peak = memoryMiB(first.ref);
      await sandbox.releaseScreen!(first.ref, { ...ctx2, keepScreenWarm: true });
      await sleep(1500);
      const afterEnd = list();
      await sleep(5000);
      const settled = memoryMiB(first.ref);
      const policy = docker([
        "exec",
        first.ref.id,
        "sh",
        "-c",
        "cat /etc/chromium/policies/managed/*.json; echo browser-processes-with-renderer-limit=$(ps -eo args= | grep '^/usr/lib/chromium/chromium' | grep -c -- '--renderer-process-limit=')",
      ]);
      scenarios.tabs = {
        pageBrowserSnapshotMedianMs: median(snapMs),
        browserErrors,
        openDuringTask: duringTask.length,
        userTabKept:
          afterEnd.some((t) => t.id === userTab) && duringTask.some((t) => t.id === userTab),
        activeTabKept: afterEnd.some((t) => t.id === opened.at(-1)),
        openAfterTaskEnd: afterEnd.length,
        closedByCapDuringTask: opened.filter((id) => !duringTask.some((t) => t.id === id)).length,
        lruClosedFirst: opened.slice(0, 4).every((id) => !duringTask.some((t) => t.id === id)),
        memory: { idleOneTab: before, peakDuringTask: peak, afterTaskEnd: settled },
        policy: policy.replace(/\s+/g, " ").slice(0, 300),
      };
    }

    // ---- disk usage + limit (candidate only) ----
    if (candidate && want("disk")) {
      const res = await fetch(`${SUPERVISOR}/computers/${first.ref.id}/disk`, {
        headers: {
          authorization: `Bearer ${TOKEN}`,
          "x-krypton-bot-id": a.computer.homeKey,
          "x-krypton-space-id": a.computer.spaceId,
        },
      });
      const usage = await res.json();
      const info = JSON.parse(docker(["inspect", first.ref.id]))[0];
      const write = await exec(first.ref, a.context(), [
        "sh",
        "-c",
        "dd if=/dev/zero of=/var/tmp/kcap-fill bs=1M count=1500 2>&1 | tail -1; rm -f /var/tmp/kcap-fill",
      ]);
      scenarios.disk = {
        usage,
        storageOpt: info.HostConfig.StorageOpt ?? null,
        driver: docker(["info", "--format", "{{.Driver}}"]),
        write1500MiBInto1g: write.out.trim(),
      };
    }

    // ---- idle sleep and transparent wake (candidate: KRYPTON idle 1 min via the harness env) ----
    if (want("idle")) {
      const idleStart = now();
      // The job the boot scheduled, at last use + idle time.
      const due = jobs.sleepDue(a.id);
      const waitMs = due ? Math.max(0, due - Date.now()) : 0;
      await sleep(waitMs + 500);
      await runAsSystem("kcap idle", () => sleepComputerIfIdle(deps, a.id));
      const sleptAfterMs = Math.round(now() - idleStart);
      const stoppedState = await state(a.id);
      const running = docker(["inspect", "-f", "{{.State.Running}}", first.ref.id]);
      // The bot's next tool call: the executor's lazy boot is provisionComputer, then the call.
      const wakeStart = now();
      const woke = await a.boot();
      const marker = await exec(woke.ref, a.context(), ["cat", "/home/krypton/kcap-marker.txt"]);
      scenarios.idle = {
        idleMinutes: process.env.KRYPTON_COMPUTER_IDLE_MINUTES ?? "(SANDBOX_IDLE_MS default)",
        jobDueAfterMs: waitMs,
        sleptAfterMs,
        stateAfterIdle: stoppedState,
        containerRunningAfterIdle: running,
        wakeMs: Math.round(now() - wakeStart),
        toolCallAfterWake: marker.code === 0 ? "ok" : `exit ${marker.code}`,
        homeIntact: marker.out.trim() === "keep-me",
        sameContainer: woke.ref.id === first.ref.id,
      };
    }

    // ---- never mid-task (candidate) ----
    if (candidate && want("busy")) {
      const ref = (await a.boot()).ref;
      const runId = (await a.startRun()).id;
      const long = exec(ref, a.context(), ["sleep", "180"]);
      await runAsSystem("kcap idle", () => sleepComputerIfIdle(deps, a.id));
      const duringRun = await state(a.id);
      await system.run.update({ where: { id: runId }, data: { status: "completed" } as never });
      // A background job (the shell tool's background mode) without a run.
      const bgRun = randomUUID();
      void exec(ref, a.context(), [
        "bash",
        "-c",
        'exec -a krypton-background-launch bash -c "$0" krypton-background-launch "$1" "$2" "$3" "$4"',
        BACKGROUND_LAUNCH,
        a.id,
        bgRun,
        "1",
        "sleep 120",
      ]).catch(() => undefined);
      await sleep(2000);
      await runAsSystem("kcap idle", () => sleepComputerIfIdle(deps, a.id));
      const duringBackground = await state(a.id);
      scenarios.busy = {
        stateDuringRunWithSleep180: duringRun,
        stateDuringBackgroundJob: duringBackground,
        sleepCommandStillRunning: docker([
          "exec",
          ref.id,
          "sh",
          "-c",
          "pgrep -fc 'sleep 180' || true",
        ]),
      };
      void long.catch(() => undefined);
      await exec(ref, a.context(), ["sh", "-c", "pkill -f 'sleep 1[28]0' || true"]);
    }

    // ---- admission (candidate: budget 3g, 2g per computer => one fits) ----
    if (candidate && want("admission")) {
      // A is running and idle for longer than the eviction grace: no use, no run, for 5 minutes.
      await system.run.updateMany({
        where: { bot: { computerId: a.id } },
        data: { status: "completed", updatedAt: new Date(Date.now() - 5 * 60_000) } as never,
      });
      await system.computer.update({
        where: { id: a.id },
        data: { updatedAt: new Date(Date.now() - 5 * 60_000) },
      });
      const b = await workspace();
      const bBoot = await b.boot();
      const aAfter = await state(a.id);
      // B busy (a run holds it); A asks for a computer and must wait, then succeed once B frees.
      const runId = (await b.startRun()).id;
      await system.computer.update({
        where: { id: b.id },
        data: { updatedAt: new Date(Date.now() - 5 * 60_000) },
      });
      process.env.KRYPTON_COMPUTER_ADMISSION_WAIT_MS = "0";
      const refused = await a.boot().then(
        () => "admitted",
        (error: Error) => `${error.name}: ${error.message}`,
      );
      const bStillRunning = await state(b.id);
      process.env.KRYPTON_COMPUTER_ADMISSION_WAIT_MS = "90000";
      const waitStart = now();
      const waiting = a.boot();
      await sleep(10_000);
      await system.run.update({ where: { id: runId }, data: { status: "completed" } as never });
      await system.run.update({
        where: { id: runId },
        data: { updatedAt: new Date(Date.now() - 5 * 60_000) } as never,
      });
      await system.computer.update({
        where: { id: b.id },
        data: { updatedAt: new Date(Date.now() - 5 * 60_000) },
      });
      const admitted = await waiting.then(
        () => "admitted",
        (error: Error) => `${error.name}: ${error.message}`,
      );
      scenarios.admission = {
        bootBms: bBoot.ms,
        idleAEvictedForB: aAfter,
        whileBBusy: refused,
        bKeptRunning: bStillRunning,
        retryAfterBFreed: admitted,
        retryWaitMs: Math.round(now() - waitStart),
        bAfter: await state(b.id),
      };
    }

    await db.prisma.$disconnect();
    await db.pool.end();
  } finally {
    console.log(JSON.stringify(report, null, 2));
    if (!values.keep) {
      // Upstream's DELETE removes each computer and its own network; rm -f only if that failed.
      for (const [id, owner] of owners) {
        await fetch(`${SUPERVISOR}/computers/${id}`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${TOKEN}`, ...owner },
        }).catch(() => undefined);
        try {
          sh("docker", ["rm", "-f", id]);
        } catch {}
      }
      removeOwnComputers();
      compose(["down", "-v", "--remove-orphans"], env);
    }
    await rm(dataDir, { recursive: true, force: true });
  }
}

/** Same launcher as BACKGROUND_WORK_LAUNCH in computer-idle.ts (marker held open on fd 9). */
const BACKGROUND_LAUNCH = [
  'marker="/tmp/krypton-background-$1-$2-$3"',
  "set -o noclobber",
  'exec 9>"$marker" || exit 1',
  "set +o noclobber",
  'exec bash -lc "$4"',
].join("\n");

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
