// Krypton fork, October 2026: self-heal of owner-only permission drift in computer homes.
import { getLogger } from "@krypton/logging";
import type Docker from "dockerode";
import { sanitizeIdentifier } from "./computer-spec.js";
import { assertComputerHomeWritable, ComputerHomeNotWritableError } from "./home-ownership.js";

/**
 * Tools run in a computer can leave its home with directories or files their own
 * user cannot write or read (Go module caches are 0555; others drop bits too). The
 * root supervisor holds only DAC_READ_SEARCH, so it cannot chmod them, and every
 * later provision failed. When the first offending entry belongs to the computer
 * user, a throwaway container running AS that user (never root, no network, no
 * capabilities, read-only image) chmods back only entries that user owns. The
 * kernel's ownership rule for chmod is the boundary: the container can do nothing
 * the computer itself could not, and foreign-owned entries still need an operator.
 */
export const HOME_REPAIR_LABEL = "krypton.homeRepair";
export const HOME_REPAIR_TIMEOUT_MS = 120_000;
export const HOME_REPAIR_COOLDOWN_MS = 10 * 60_000;
/**
 * A large home (millions of files) takes minutes to walk, longer than a start request waits.
 * A passed walk is reused for this long, and starts of the same home share one walk, so the
 * retry after a timed-out start proceeds instead of walking again.
 */
export const HOME_CHECK_PASS_TTL_MS = 30 * 60_000;
const HOME_REPAIR_MOUNT = "/home/krypton";
const SAMPLE_SIZE = 5;
const SAMPLE_PATH_CHARS = 120;

/**
 * `$1` is the home, `$2` the uid. Directories are fixed with `\;` so find can descend
 * into a directory it just opened up. find never follows symlinks (-P is the default)
 * and `! -type l` keeps them out; a symlink swapped in afterwards resolves inside this
 * container, whose only writable view is the home itself. Prints one relative path
 * per fixed entry, keeps a short sample, and ends with "fixed <count>". find's errors
 * are dropped (nobody reads them, and a hostile tree could flood the container log);
 * pipefail still reports them in the exit code.
 */
export const HOME_REPAIR_SCRIPT = [
  "set -o pipefail",
  `find "$1" -xdev ! -type l -uid "$2" \\( \\( -type d ! -perm -u=rwx -exec chmod u+rwx {} \\; -printf '%P\\n' \\) -o \\( ! -type d ! -perm -u=r -printf '%P\\n' -exec chmod u+rw {} + \\) \\) 2>/dev/null | awk -v n=${SAMPLE_SIZE} 'NR<=n{print ($0==""?".":substr($0,1,${SAMPLE_PATH_CHARS}))} END{print "fixed " NR}'`,
].join("\n");

export function homeSelfHealEnabled(value = process.env.SANDBOX_HOME_SELF_HEAL): boolean {
  return !/^(false|0|off|no)$/i.test(value?.trim() ?? "");
}

export interface HomeRepairTarget {
  botId: string;
  uid: number;
  gid: number;
  /** Host path of the home, as the computer's bind mount uses it. */
  homePath: string;
  homeVolume?: { name: string; subpath: string };
}

export interface HomeRepairResult {
  exitCode: number | null;
  fixed: number;
  sample: string[];
  timedOut: boolean;
}

export function homeRepairContainerName(botId: string) {
  return `krypton-home-repair-${sanitizeIdentifier(botId)}`;
}

export function homeRepairContainerOptions(target: HomeRepairTarget, imageId: string) {
  for (const id of [target.uid, target.gid]) {
    if (!Number.isInteger(id) || id < 0) throw new Error("home repair needs a numeric uid and gid");
    if (id === 0) throw new Error("home repair never runs as root");
  }
  return {
    name: homeRepairContainerName(target.botId),
    // By ID: never pulled, and not counted as a computer by image name.
    Image: imageId,
    User: `${target.uid}:${target.gid}`,
    Entrypoint: ["bash", "-c", HOME_REPAIR_SCRIPT, "home-repair"],
    Cmd: [HOME_REPAIR_MOUNT, String(target.uid)],
    // The image preloads nss_wrapper, whose files only computer startup creates. PATH and
    // cwd are fixed so nothing planted in the home can stand in for find, chmod or awk.
    Env: ["LD_PRELOAD=", "PATH=/usr/sbin:/usr/bin:/sbin:/bin"],
    WorkingDir: "/",
    Labels: { [HOME_REPAIR_LABEL]: "true", "krypton.homeRepair.botId": target.botId },
    HostConfig: {
      ...(target.homeVolume
        ? {
            Binds: undefined,
            Mounts: [
              {
                Type: "volume" as const,
                Source: target.homeVolume.name,
                Target: HOME_REPAIR_MOUNT,
                VolumeOptions: {
                  NoCopy: true,
                  Subpath: target.homeVolume.subpath,
                } as Docker.MountSettings["VolumeOptions"],
              },
            ],
          }
        : { Binds: [`${target.homePath}:${HOME_REPAIR_MOUNT}`], Mounts: undefined }),
      NetworkMode: "none",
      CapDrop: ["ALL"],
      Privileged: false,
      SecurityOpt: ["no-new-privileges:true"],
      ReadonlyRootfs: true,
      Tmpfs: { "/tmp": "rw,noexec,nosuid,nodev,size=16m" },
      PidsLimit: 64,
      Memory: 256 * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      AutoRemove: false,
      RestartPolicy: { Name: "no" as const },
    },
  };
}

export function parseHomeRepairOutput(stdout: string): { fixed: number; sample: string[] } {
  const lines = stdout.split("\n").filter(Boolean);
  const last = /^fixed (\d+)$/.exec(lines.at(-1) ?? "");
  return { fixed: last ? Number(last[1]) : 0, sample: last ? lines.slice(0, -1) : lines };
}

/** Docker log frames (8-byte header: stream, 3 pad, uint32 size); stdout only. */
function demuxStdout(buffer: Buffer): string {
  const out: Buffer[] = [];
  for (let offset = 0; offset + 8 <= buffer.length; ) {
    const size = buffer.readUInt32BE(offset + 4);
    if (buffer[offset] === 1) out.push(buffer.subarray(offset + 8, offset + 8 + size));
    offset += 8 + size;
  }
  return Buffer.concat(out).toString("utf8");
}

export async function runHomeRepairContainer(
  docker: Docker,
  image: string,
  target: HomeRepairTarget,
  timeoutMs = HOME_REPAIR_TIMEOUT_MS,
): Promise<HomeRepairResult> {
  const { Id: imageId } = await docker.getImage(image).inspect();
  const options = homeRepairContainerOptions(target, imageId);
  // A supervisor that died mid-repair leaves its container behind under this name.
  await docker
    .getContainer(options.name)
    .remove({ force: true })
    .catch(() => undefined);
  const container = await docker.createContainer(options);
  let timer: NodeJS.Timeout | undefined;
  try {
    await container.start();
    const result = await Promise.race([
      container.wait() as Promise<{ StatusCode?: number }>,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
        timer.unref();
      }),
    ]);
    if (!result) {
      await container.kill().catch(() => undefined);
      return { exitCode: null, fixed: 0, sample: [], timedOut: true };
    }
    const logs = (await container.logs({ stdout: true, stderr: false })) as unknown as Buffer;
    return {
      exitCode: result.StatusCode ?? null,
      ...parseHomeRepairOutput(demuxStdout(logs)),
      timedOut: false,
    };
  } finally {
    clearTimeout(timer);
    await container.remove({ force: true }).catch(() => undefined);
  }
}

type AuditLevel = "info" | "warn";

export interface HomeSelfHealDeps {
  enabled: boolean;
  cooldownMs: number;
  repair: (target: HomeRepairTarget) => Promise<HomeRepairResult>;
  check?: (root: string, uid: number, gid: number) => Promise<void>;
  log?: (level: AuditLevel, fields: Record<string, unknown>) => void;
  now?: () => number;
}

function defaultAudit(level: AuditLevel, fields: Record<string, unknown>) {
  getLogger()[level]("computer home self-heal", fields);
}

/**
 * Validates a home before a computer gets it, repairing uid-owned permission drift
 * at most once per home per cooldown. Always ends in the checker's own error when
 * the home stays unusable.
 */
export function createHomeSelfHeal(deps: HomeSelfHealDeps) {
  const walk = deps.check ?? assertComputerHomeWritable;
  const log = deps.log ?? defaultAudit;
  const now = deps.now ?? Date.now;
  // ponytail: in-memory, per supervisor process; a restart walks once more.
  const passedAt = new Map<string, number>();
  const inFlight = new Map<string, Promise<void>>();
  const check = (root: string, uid: number, gid: number): Promise<void> => {
    const key = `${uid}:${gid}:${root}`;
    const passed = passedAt.get(key);
    if (passed !== undefined && now() - passed < HOME_CHECK_PASS_TTL_MS) return Promise.resolve();
    const running = inFlight.get(key);
    if (running) return running;
    const started = Promise.resolve()
      .then(() => walk(root, uid, gid))
      .then(() => {
        passedAt.set(key, now());
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, started);
    return started;
  };
  // ponytail: in-memory guard, reset by a supervisor restart; that is one extra attempt at most.
  const attempts = new Map<string, number>();

  return async (request: HomeRepairTarget & { serviceHomePath: string }): Promise<void> => {
    const { serviceHomePath, uid, gid } = request;
    try {
      await check(serviceHomePath, uid, gid);
      return;
    } catch (error) {
      if (
        !deps.enabled ||
        !(error instanceof ComputerHomeNotWritableError) ||
        !error.ownedByUid ||
        uid === 0 ||
        gid === 0
      ) {
        throw error;
      }
      const audit = { "home.bot_id": request.botId, "home.uid": uid };
      const started = now();
      const last = attempts.get(serviceHomePath);
      if (last !== undefined && started - last < deps.cooldownMs) {
        log("warn", { ...audit, "home.outcome": "skipped-cooldown" });
        throw error;
      }
      attempts.set(serviceHomePath, started);

      let result: HomeRepairResult;
      try {
        result = await deps.repair(request);
      } catch (repairError) {
        log("warn", {
          ...audit,
          "home.outcome": "repair-failed",
          "home.error": repairError instanceof Error ? repairError.message : String(repairError),
          "home.duration_ms": now() - started,
        });
        throw error;
      }
      const fields = {
        ...audit,
        "home.fixed": result.fixed,
        "home.sample": result.sample,
        "home.exit_code": result.exitCode,
        "home.timed_out": result.timedOut,
      };
      try {
        await check(serviceHomePath, uid, gid);
      } catch (afterError) {
        log("warn", {
          ...fields,
          "home.outcome": "still-failing",
          "home.duration_ms": now() - started,
        });
        throw afterError;
      }
      log("info", { ...fields, "home.outcome": "healed", "home.duration_ms": now() - started });
    }
  };
}
