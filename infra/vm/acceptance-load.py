#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: bounded multi-computer load acceptance.
"""Bounded 1/2/4-computer load acceptance for the dedicated guest.

Run as root inside the guest in synthetic acceptance mode with no other computers
running. Boots fresh synthetic computers through the native API, records cold and
warm desktop starts, then runs a capped browser, CPU/IO and input-to-frame workload
in each one while sampling guest CPU, memory, swap and OOM. Only the computers this
run created are stopped. Outer-host metrics come from the operator sampler below.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from pathlib import Path
import runpy
import secrets
import signal
import statistics
import subprocess
import sys
import threading
import time

BASE = Path("/opt/krypton-candidate")
STATE = BASE / "acceptance-load-state.json"
API = "krypton-candidate-api-1"
SUPERVISOR = "krypton-candidate-supervisor-1"
MIN_MINUTES = 30
COLD_START_S = 30
WARM_START_S = 10
INPUT_P95_MS = 500
PROBE_TIMEOUT_MS = 3000
CYCLE_MS = 20000
MAX_ERROR_RATIO = 0.01
SWAP_GROWTH_KB = 64 * 1024
HOST_MIN_AVAILABLE = 0.10
HOST_MAX_LOAD_PER_CPU = 1.0
# Explicit caps: 20 s timeout, nice 10, 64 MiB of disk and one gzip core.
TASK = ["timeout", "20", "nice", "-n", "10", "sh", "-c",
        "head -c 64M /dev/urandom >.krypton-load && gzip -1 <.krypton-load >/dev/null; s=$?; rm -f .krypton-load; exit $s"]
HOST_SAMPLER = r"""start=$(date +%s); while :; do awk -v ts="$(date +%s)" -v cpus="$(nproc)" -v oomj="$(journalctl -k -q --no-pager --since "@$start" | grep -ci oom)" '/^MemTotal:/{mt=$2} /^MemAvailable:/{ma=$2} /^SwapTotal:/{st=$2} /^SwapFree:/{sf=$2} /^oom_kill /{ok=$2} FILENAME=="/proc/loadavg"{l=$1} END{printf "{\"ts\":%d,\"cpus\":%d,\"load1\":%s,\"mem_total_kb\":%d,\"mem_available_kb\":%d,\"swap_total_kb\":%d,\"swap_free_kb\":%d,\"oom_kill\":%d,\"oom_journal\":%d}\n",ts,cpus,l,mt,ma,st,sf,ok,oomj}' /proc/loadavg /proc/meminfo /proc/vmstat; sleep 10; done >>krypton-host-metrics.jsonl"""

# Runs inside the synthetic API container with the same adapter as acceptance-adapter.mjs.
HELPER = r"""
import { createInterface } from "node:readline";
import { DockerSandboxProvider } from "/app/packages/adapters/src/docker-sandbox.ts";
import { createDb } from "/app/packages/db/src/client.ts";

if (!process.env.DATABASE_URL.endsWith("/krypton_task5_acceptance")) throw new Error("Synthetic database required");
const { prisma } = createDb(process.env.DATABASE_URL);
const sandbox = new DockerSandboxProvider(process.env.SANDBOX_SUPERVISOR_URL);
const { fixture } = globalThis;
const emit = (event) => process.stdout.write(JSON.stringify(event) + "\n");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (error) => String(error?.message ?? error).slice(0, 300);

async function target(id) {
  const bot = await prisma.bot.findUniqueOrThrow({ where: { id }, include: { computer: true } });
  if (!bot.computer?.providerRef) throw new Error("computer not provisioned");
  const base = { spaceId: bot.spaceId, userId: bot.userId, botId: id, operationId: "load-acceptance", traceId: "load-acceptance" };
  return [{ id: bot.computer.providerRef, botId: id, kind: "docker" }, (ms = 60000) => ({ ...base, signal: AbortSignal.timeout(ms) })];
}

async function frame(id) {
  const deadline = Date.now() + 120000;
  for (;;) {
    try {
      const [computer, context] = await target(id);
      await sandbox.observe(computer, context());
      return emit({ op: "frame", bot: id, ok: true, ts: Date.now() / 1000 });
    } catch (error) {
      if (Date.now() > deadline) return emit({ op: "frame", bot: id, ok: false, error: message(error) });
      await sleep(250);
    }
  }
}

async function timed(id, kind, task) {
  const started = performance.now();
  try {
    emit({ op: "step", bot: id, kind, ok: true, ...(await task()), ms: performance.now() - started });
  } catch (error) {
    emit({ op: "step", bot: id, kind, ok: false, error: message(error), ms: performance.now() - started });
  }
}

// A key echoed by a focused xterm always changes the frame; frameId is the image SHA-256.
async function probe(computer, context) {
  await sandbox.act(computer, { actions: [{ kind: "focus", application: "xterm" }, { kind: "wait", ms: 500 }], observe: false }, context());
  const before = (await sandbox.observe(computer, context())).frameId;
  const started = performance.now();
  let current = (await sandbox.act(computer, { actions: [{ kind: "key", key: "x" }], observe: true }, context())).observation.frameId;
  while (current === before && performance.now() - started < fixture.probeTimeoutMs) {
    current = (await sandbox.observe(computer, context())).frameId;
  }
  const latencyMs = performance.now() - started;
  await sandbox.act(computer, { actions: [{ kind: "key", key: "u", modifiers: ["ctrl"] }], observe: false }, context());
  return { ok: current !== before, latencyMs };
}

async function work(id, until) {
  const [computer, context] = await target(id);
  await timed(id, "warmup", () => sandbox.act(computer, { actions: [{ kind: "focus", application: "xterm" }, { kind: "wait", ms: 2000 }], observe: false }, context()).then(() => ({})));
  while (Date.now() < until) {
    const cycle = Date.now();
    await timed(id, "browse", async () => {
      const page = await sandbox.pageBrowser(computer, { command: "navigate", url: fixture.url }, context());
      if (!page.ok) throw new Error("navigation failed");
      await sandbox.act(computer, { actions: [{ kind: "scroll", direction: "down", amount: 5 }, { kind: "scroll", direction: "up", amount: 5 }], observe: false }, context());
      return {};
    });
    await timed(id, "task", async () => {
      let code;
      for await (const event of sandbox.execute(computer, { argv: fixture.task, timeoutMs: 30000 }, context())) {
        if (event.type === "exit") code = event.code;
      }
      if (code !== 0) throw new Error(`bounded task exit ${code}`);
      return {};
    });
    await timed(id, "probe", () => probe(computer, context));
    await sleep(Math.max(0, Math.min(cycle + fixture.cycleMs, until) - Date.now()));
  }
}

async function handle(command) {
  if (command.op === "frame") return frame(command.bot);
  if (command.op === "load") {
    const until = Date.now() + command.seconds * 1000;
    await Promise.all(command.bots.map((id) => work(id, until).catch((error) => emit({ op: "error", bot: id, error: message(error) }))));
    return emit({ op: "done" });
  }
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => handle(JSON.parse(line)).catch((error) => emit({ op: "error", error: message(error) })));
// Closing stdin (normal end, interruption or a killed driver) ends all helper work.
lines.on("close", () => process.exit(0));
emit({ op: "ready" });
"""


def run(args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=120).stdout


def percentile(values, pct):
    """Nearest-rank percentile; None for no samples."""
    ordered = sorted(values)
    if not ordered:
        return None
    return ordered[max(0, math.ceil(pct / 100 * len(ordered)) - 1)]


def parse_counters(text):
    """/proc/meminfo ("Key:  123 kB") and /proc/vmstat ("key 123") as integers."""
    counters = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[1].isdigit():
            counters[parts[0].rstrip(":")] = int(parts[1])
    return counters


def cpu_times(stat_text):
    """(busy, total) jiffies from the aggregate /proc/stat cpu line."""
    values = [int(value) for value in stat_text.splitlines()[0].split()[1:]]
    idle = values[3] + (values[4] if len(values) > 4 else 0)
    return sum(values) - idle, sum(values)


def cpu_percent(previous, current):
    busy, total = current[0] - previous[0], current[1] - previous[1]
    return round(100 * busy / total, 1) if total > 0 else 0.0


def swap_growth_kb(used):
    """Last-quarter minus first-quarter median: spikes that recover are not persistent."""
    if len(used) < 4:
        return None
    quarter = len(used) // 4
    return statistics.median(used[-quarter:]) - statistics.median(used[:quarter])


def counter_delta(samples, key):
    values = [sample[key] for sample in samples if key in sample]
    return values[-1] - values[0] if values else None


def load_host_samples(path, start, end):
    """Operator JSONL in the run window; a partial line from a live writer is skipped."""
    samples = []
    for line in Path(path).read_text().splitlines():
        try:
            sample = json.loads(line)
        except ValueError:
            continue
        if isinstance(sample, dict) and start <= sample.get("ts", -1) <= end:
            samples.append(sample)
    return samples


def cap_refusal(computers, cap):
    if cap == 0 or computers <= cap:
        return None
    return (f"Refusing {computers} computers: the running supervisor has SANDBOX_MAX_ACTIVE_COMPUTERS={cap}. "
            f"For this test only, set services.supervisor.environment.SANDBOX_MAX_ACTIVE_COMPUTERS to \"{computers}\" "
            f"in the synthetic {BASE / 'acceptance-compose.json'} and run systemctl restart krypton-candidate.service. "
            "Never raise the production compose value unless this run passes (see docs/load-acceptance.md).")


def criterion(passed, value, target):
    return {"pass": passed, "value": value, "target": target}


def at_most(value, limit):
    return None if value is None else value <= limit


def host_criteria(samples):
    if len(samples) < 2:
        missing = criterion(None, None, "operator --host-metrics-file covering the run")
        return {"host_oom": missing, "host_swap": missing, "host_starvation": missing}
    oom = {"vmstat_oom_kill": counter_delta(samples, "oom_kill"), "journal_oom_lines": counter_delta(samples, "oom_journal")}
    growth = swap_growth_kb([s["swap_total_kb"] - s["swap_free_kb"] for s in samples])
    available = min(s["mem_available_kb"] / s["mem_total_kb"] for s in samples)
    load = percentile([s["load1"] / s["cpus"] for s in samples], 95)
    return {
        "host_oom": criterion(not any(oom.values()), oom, "no kernel OOM kill or OOM journal line"),
        "host_swap": criterion(at_most(growth, SWAP_GROWTH_KB), growth, f"<= {SWAP_GROWTH_KB} KiB persistent swap growth"),
        "host_starvation": criterion(available >= HOST_MIN_AVAILABLE and load <= HOST_MAX_LOAD_PER_CPU,
                                     {"min_available_ratio": round(available, 3), "p95_load_per_cpu": round(load, 2)},
                                     f"MemAvailable >= {HOST_MIN_AVAILABLE:.0%} and p95 load1/CPU <= {HOST_MAX_LOAD_PER_CPU}"),
    }


def evaluate(report):
    """Return (criteria, verdict); verdict is PASS only when every criterion passed."""
    steps = [event for event in report["events"] if event.get("op") in ("step", "error")]
    failures = [event for event in steps if not event.get("ok")]
    latencies = [event["latencyMs"] for event in steps if "latencyMs" in event]
    probed = {event["bot"] for event in steps if event.get("kind") == "probe" and event.get("ok")}
    guest = [sample for sample in report["guest_samples"] if "error" not in sample]
    cold, warm = list(report["cold_start_s"].values()), list(report["warm_start_s"].values())
    complete = len(cold) == len(warm) == report["computers"]
    p95 = percentile(latencies, 95)
    oom = {"vmstat_oom_kill": counter_delta(guest, "oom_kill"), "journal_oom_lines": report["guest_oom_journal"],
           "oom_killed_containers": report["oom_killed"]}
    growth = swap_growth_kb([s["swap_total_kb"] - s["swap_free_kb"] for s in guest])
    minutes = round(report["load_seconds"] / 60, 1)
    criteria = {
        "duration": criterion(minutes >= MIN_MINUTES, minutes, f">= {MIN_MINUTES} min of parallel load"),
        "cold_start": criterion(complete and max(cold) <= COLD_START_S, max(cold, default=None), f"<= {COLD_START_S} s"),
        "warm_start": criterion(complete and max(warm) <= WARM_START_S, max(warm, default=None), f"<= {WARM_START_S} s"),
        "input_to_frame_p95": criterion(at_most(p95, INPUT_P95_MS), p95 and round(p95), f"<= {INPUT_P95_MS} ms"),
        "workload": criterion(bool(steps) and len(failures) <= MAX_ERROR_RATIO * len(steps)
                              and len(probed) == report["computers"] and all(report["survived"].values())
                              and report["computers"] == len(report["survived"]) and not report["errors"],
                              {"steps": len(steps), "failures": len(failures), "errors": len(report["errors"])},
                              f"<= {MAX_ERROR_RATIO:.0%} failed steps, every computer probed and still running"),
        "guest_oom": criterion(not any(oom.values()), oom, "no kernel/container OOM kill or OOM journal line"),
        "guest_swap": criterion(at_most(growth, SWAP_GROWTH_KB), growth, f"<= {SWAP_GROWTH_KB} KiB persistent swap growth"),
        **host_criteria(report.get("host_samples", [])),
    }
    results = [item["pass"] for item in criteria.values()]
    verdict = "FAIL" if False in results else "PASS" if all(results) else "INCOMPLETE"
    return criteria, verdict


def finish(report, output):
    report["criteria"], report["verdict"] = evaluate(report)
    guest = [sample for sample in report["guest_samples"] if "cpu" in sample]
    report["guest_summary"] = {  # Informational; the guest is expected to be busy.
        "cpu_p95_percent": percentile([cpu_percent(a["cpu"], b["cpu"]) for a, b in zip(guest, guest[1:])], 95),
        "min_mem_available_ratio": min((round(s["mem_available_kb"] / s["mem_total_kb"], 3) for s in guest), default=None),
    }
    Path(output).write_text(json.dumps(report, indent=2))
    print("Guest: " + json.dumps(report["guest_summary"]))
    for problem in report["errors"] + report["cleanup_errors"]:
        print("ERROR " + problem)
    for name, item in report["criteria"].items():
        status = {True: "PASS", False: "FAIL", None: "NOT MEASURED"}[item["pass"]]
        print(f"{status} {name}: {json.dumps(item['value'])} (target {item['target']})")
    print(f"{report['verdict']} {report['computers']}-computer load acceptance; report {output}")
    return 0 if report["verdict"] == "PASS" else 1


class Helper:
    def __init__(self, fixture, log):
        source = "globalThis.fixture=" + json.dumps(fixture) + ";\n" + HELPER
        self.process = subprocess.Popen(
            ["docker", "exec", "-i", "-w", "/app", API, "node", "--import", "tsx", "--input-type=module", "-e", source],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log, text=True, bufsize=1)
        self.lock = threading.Lock()
        if self.read().get("op") != "ready":
            raise RuntimeError("Load helper did not start")

    def send(self, message):
        with self.lock:
            self.process.stdin.write(json.dumps(message) + "\n")
            self.process.stdin.flush()

    def read(self):
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("Load helper exited; see acceptance-load-helper.log")
        return json.loads(line)

    def close(self):
        try:
            self.process.stdin.close()
            self.process.wait(timeout=30)
        except (OSError, subprocess.TimeoutExpired):
            self.process.kill()


def client(native):
    api = native()
    if STATE.exists():
        user = json.loads(STATE.read_text())
        status, _ = api.request("/api/auth/sign-in/email", user)
    else:
        user = {"email": f"load-{secrets.token_hex(4)}@example.test", "password": secrets.token_hex(24)}
        status, _ = api.request("/api/auth/sign-up/email", {**user, "name": "Load fixture"})
        if status == 200:
            STATE.write_text(json.dumps(user))
            os.chmod(STATE, 0o600)
    if status != 200:
        raise SystemExit(f"Synthetic load user sign-in failed ({status}); remove {STATE} if the fixture DB was recreated")
    return api


def start_all(api, helper, bots):
    """Concurrent native boot; each start ends at the first desktop frame."""
    started = {}

    def boot(bot):
        started[bot] = time.time()
        state = api.rpc("computer/boot", {"botId": bot})["state"]
        if state != "running":
            raise ValueError(f"computer/boot returned {state}")
        helper.send({"op": "frame", "bot": bot})

    with ThreadPoolExecutor(len(bots)) as pool:
        for future in [pool.submit(boot, bot) for bot in bots]:
            future.result()
    frames = {}
    while len(frames) < len(bots):
        event = helper.read()
        if event.get("op") != "frame" or not event["ok"]:
            raise ValueError("No desktop frame: " + json.dumps(event))
        frames[event["bot"]] = round(event["ts"] - started[event["bot"]], 2)
    return frames


def guest_sample(names):
    memory = parse_counters(Path("/proc/meminfo").read_text())
    sample = {
        "ts": time.time(),
        "load1": float(Path("/proc/loadavg").read_text().split()[0]),
        "cpu": cpu_times(Path("/proc/stat").read_text()),
        "mem_total_kb": memory["MemTotal"],
        "mem_available_kb": memory["MemAvailable"],
        "swap_total_kb": memory["SwapTotal"],
        "swap_free_kb": memory["SwapFree"],
        "oom_kill": parse_counters(Path("/proc/vmstat").read_text()).get("oom_kill", 0),
    }
    stats = run(["docker", "stats", "--no-stream", "--format", "{{json .}}", *names])
    sample["containers"] = [{key: item.get(key) for key in ("Name", "CPUPerc", "MemUsage", "PIDs")}
                            for item in map(json.loads, stats.splitlines())]
    return sample


def monitor(stop, api, bots, samples, interval):
    """Fixed-interval guest sampling; heartbeats keep idle retirement from ending the run."""
    beat = 0.0
    while not stop.is_set():
        try:
            samples.append(guest_sample(["krypton-bot-" + bot for bot in bots]))
        except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
            samples.append({"ts": time.time(), "error": f"{type(error).__name__}: {str(error)[:200]}"})
        if time.monotonic() - beat >= 60:
            beat = time.monotonic()
            for bot in bots:
                try:
                    api.rpc("computer/heartbeat", {"botId": bot})
                except (OSError, ValueError) as error:
                    samples.append({"ts": time.time(), "error": f"heartbeat: {str(error)[:200]}"})
        stop.wait(interval)


def interrupt(signum, _frame):
    raise SystemExit(128 + signum)


def main(args):
    config = json.loads((BASE / "launcher.json").read_text())
    if not config["compose_file"].endswith("acceptance-compose.json"):
        raise SystemExit("Synthetic acceptance mode required: run acceptance-mode.py enter first")
    env = json.loads(run(["docker", "inspect", SUPERVISOR]))[0]["Config"]["Env"]
    # Same default as the supervisor's resolveActiveComputerLimit for an unset/empty value.
    cap = int(next((item.split("=", 1)[1] for item in env if item.startswith("SANDBOX_MAX_ACTIVE_COMPUTERS=")), "").strip() or 2)
    refusal = cap_refusal(args.computers, cap)
    if refusal:
        raise SystemExit(refusal)
    if run(["docker", "ps", "-q", "--filter", "label=krypton.managed=true"]).strip():
        raise SystemExit("Other computers are running; stop them through the native app first (the cap is global)")
    signal.signal(signal.SIGTERM, interrupt)
    signal.signal(signal.SIGHUP, interrupt)
    api = client(runpy.run_path(str(Path(__file__).with_name("acceptance-native.py")))["Native"])
    report = {"computers": args.computers, "minutes": args.minutes, "cap": cap, "interval_s": args.interval,
              "url": args.url, "started_at": time.time(), "bots": [], "cold_start_s": {}, "warm_start_s": {},
              "load_seconds": 0, "events": [], "guest_samples": [], "guest_oom_journal": 0, "oom_killed": [],
              "survived": {}, "errors": [], "cleanup_errors": []}
    run_id = secrets.token_hex(3)
    stop = threading.Event()
    sampler = None
    with (BASE / "acceptance-load-helper.log").open("w") as log:
        helper = Helper({"url": args.url, "task": TASK, "cycleMs": CYCLE_MS, "probeTimeoutMs": PROBE_TIMEOUT_MS}, log)
        try:
            for index in range(args.computers):
                bot = api.rpc("bots/create", {"name": f"Load {run_id}-{index}", "title": "", "description": "",
                                              "notifyOnFinish": False, "computerMode": "dedicated"})
                report["bots"].append(bot["id"])
            bots = report["bots"]
            report["cold_start_s"] = start_all(api, helper, bots)
            print("Cold starts (s): " + json.dumps(report["cold_start_s"]), flush=True)
            for bot in bots:
                api.rpc("computer/stop", {"botId": bot})
            report["warm_start_s"] = start_all(api, helper, bots)
            print("Warm starts (s): " + json.dumps(report["warm_start_s"]), flush=True)
            sampler = threading.Thread(target=monitor, args=(stop, api, bots, report["guest_samples"], args.interval), daemon=True)
            sampler.start()
            load_started = time.monotonic()
            helper.send({"op": "load", "bots": bots, "seconds": args.minutes * 60})
            while (event := helper.read()).get("op") != "done":
                report["events"].append(event)
            report["load_seconds"] = round(time.monotonic() - load_started)
            stop.set()
            sampler.join()
            for bot in bots:
                name = "krypton-bot-" + bot
                report["survived"][bot] = api.rpc("computer/status", {"botId": bot})["state"] == "running"
                if run(["docker", "inspect", "--format", "{{.State.OOMKilled}}", name]).strip() == "true":
                    report["oom_killed"].append(name)
        except BaseException as error:  # Record any abort, including signals, then clean up.
            report["errors"].append(f"{type(error).__name__}: {str(error)[:300]}")
        finally:
            for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
                signal.signal(number, signal.SIG_IGN)
            stop.set()
            if sampler:
                sampler.join()
            helper.close()
            for bot in report["bots"]:
                try:
                    api.rpc("computer/stop", {"botId": bot})
                except (OSError, ValueError) as error:
                    report["cleanup_errors"].append(f"{bot}: {str(error)[:200]}")
    report["ended_at"] = time.time()
    try:
        journal = run(["journalctl", "-k", "-q", "--no-pager", "--since", "@" + str(int(report["started_at"]))])
        report["guest_oom_journal"] = sum("oom" in line.lower() for line in journal.splitlines())
    except (OSError, subprocess.SubprocessError) as error:
        report["errors"].append(f"journal: {type(error).__name__}")
    if args.host_metrics_file:
        report["host_samples"] = load_host_samples(args.host_metrics_file, report["started_at"], report["ended_at"])
    return finish(report, args.output)


def fold(args):
    """Re-evaluate a finished guest report with the outer-host samples; no guest access."""
    report = json.loads(Path(args.from_report).read_text())
    report["host_samples"] = load_host_samples(args.host_metrics_file, report["started_at"], report["ended_at"])
    return finish(report, args.output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="Outer-host sampler (run as root on the KVM host for the whole run, then Ctrl-C):\n\n  "
               + HOST_SAMPLER + "\n\nFold it in with --from-report REPORT --host-metrics-file "
               "krypton-host-metrics.jsonl --output FINAL. See docs/load-acceptance.md.")
    parser.add_argument("--computers", type=int, choices=(1, 2, 4))
    parser.add_argument("--minutes", type=int, default=MIN_MINUTES)
    parser.add_argument("--output", required=True)
    parser.add_argument("--interval", type=int, default=10, help="guest sample seconds")
    parser.add_argument("--url", default="https://example.com", help="public page the browser workload loads")
    parser.add_argument("--host-metrics-file", help="outer-host sampler JSONL")
    parser.add_argument("--from-report", help="re-evaluate this guest report with --host-metrics-file")
    arguments = parser.parse_args()
    if arguments.from_report:
        if not arguments.host_metrics_file:
            parser.error("--from-report requires --host-metrics-file")
        sys.exit(fold(arguments))
    if not arguments.computers or arguments.minutes < 1 or arguments.interval < 1:
        parser.error("--computers is required; --minutes and --interval must be positive")
    sys.exit(main(arguments))
