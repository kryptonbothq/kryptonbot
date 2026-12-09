#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: supervised private deployment.
"""The only supported supervisor start path for the private Linux guest."""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import signal
import subprocess
import time
import uuid


def command(args):
    return subprocess.run(args, check=True, text=True, capture_output=True, timeout=120).stdout


def normalized(tokens):
    groups = []
    index = 0
    while index < len(tokens):
        negate = tokens[index] == "!"
        if negate:
            index += 1
        option = tokens[index]
        index += 1
        values = []
        while index < len(tokens) and not tokens[index].startswith("-") and tokens[index] != "!":
            value = tokens[index].lower()
            if option == "--ctstate":
                value = ",".join(sorted(value.split(",")))
            values.append(value)
            index += 1
        groups.append((option, negate, tuple(values)))
    return sorted(groups)


def apply_and_verify(rules, run=command):
    run(["bash", rules, "--apply"])
    expected = {}
    for line in run(["bash", rules, "--print"]).splitlines():
        parts = shlex.split(line)
        if len(parts) < 5 or parts[0] not in ("iptables", "ip6tables") or parts[1] != "-I" or parts[3] != "1":
            raise ValueError("Unknown egress rule format")
        expected.setdefault((parts[0], parts[2]), []).insert(0, normalized(parts[4:]))
    if {tool for tool, _ in expected} != {"iptables", "ip6tables"}:
        raise ValueError("Missing egress family")
    for (tool, chain), wanted in expected.items():
        current = []
        for line in run([tool, "-w", "-S", chain]).splitlines():
            parts = shlex.split(line)
            if parts[:2] == ["-A", chain]:
                current.append(normalized(parts[2:]))
        if current[:len(wanted)] != wanted:
            raise ValueError("Egress prefix verification failed")
    for key in ("net.bridge.bridge-nf-call-iptables", "net.bridge.bridge-nf-call-ip6tables"):
        if run(["sysctl", "-n", key]).strip() != "1":
            raise ValueError("Bridge firewall unavailable")


def verify_epoch(current, previous):
    if not current.get("daemon") or not current.get("policy"):
        raise ValueError("Missing lifecycle invocation")
    if previous and current["daemon"] != previous["daemon"] and current["policy"] == previous["policy"]:
        raise ValueError("Docker recovery requires a fresh policy invocation")


def epoch():
    result = {}
    for key, unit in (("daemon", "docker.service"), ("policy", "krypton-computer-egress.service")):
        properties = dict(line.split("=", 1) for line in command(["systemctl", "show", unit, "-p", "InvocationID", "-p", "ActiveState", "-p", "ExecMainStartTimestampMonotonic"]).splitlines())
        if properties.get("ActiveState") != "active":
            raise ValueError("Required lifecycle unit is inactive")
        result[key] = properties["InvocationID"]
        result[key + "_start"] = int(properties["ExecMainStartTimestampMonotonic"])
    if result["policy_start"] < result["daemon_start"]:
        raise ValueError("Policy predates Docker lifecycle")
    return result


def release_quarantine():
    from recovery import QUARANTINE
    for tool in ("ip6tables", "iptables"):
        for chain in ("INPUT", "FORWARD"):
            while subprocess.run([tool, "-w", "-C", chain, *QUARANTINE], capture_output=True).returncode == 0:
                command([tool, "-w", "-D", chain, *QUARANTINE])


def public_mode(config):
    """Compose files and interpolation values for the optional public dashboard listener.

    Without public_origin the private loopback candidate is unchanged.
    """
    origin = config.get("public_origin")
    if origin is None:
        return [], {}
    # Exact browser Origin form: lowercase DNS name, implicit port 443, no path or query.
    match = re.fullmatch(r"https://((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})", origin) if type(origin) is str else None
    if not match:
        raise ValueError("public_origin must be a lowercase https origin without port, path or query")
    # Synthetic acceptance state opens registration; it must never be published.
    if Path(config["compose_file"]).name != "docker-compose.krypton.yml":
        raise ValueError("Public ingress serves only the owner candidate")
    environment = dict(line.split("=", 1) for line in Path(config["env_file"]).read_text().splitlines() if "=" in line)
    # An open bootstrap window would let anyone claim the allowlisted owner email.
    if environment.get("KRYPTON_BOOTSTRAP_SIGNUPS") != "false":
        raise ValueError("Bootstrap the owner privately before public ingress")
    override = str(Path(config["compose_file"]).with_name("docker-compose.krypton-public.yml"))
    return ["-f", override], {"KRYPTON_ORIGIN": origin, "KRYPTON_PUBLIC_HOST": match.group(1)}


def memory_mode(config):
    """Compose files for the optional built-in Supermemory server ("memory": "supermemory").

    Synthetic acceptance state runs without it so its fixtures never reach the owner's memory.
    """
    memory = config.get("memory")
    if memory is None or Path(config["compose_file"]).name != "docker-compose.krypton.yml":
        return []
    if memory != "supermemory" or not str(config["images"].get("supermemory", "")).startswith("sha256:"):
        raise ValueError("memory must be supermemory with a pinned supermemory image")
    return ["-f", str(Path(config["compose_file"]).with_name("docker-compose.krypton-memory.yml"))]


def ops_mode(config):
    """Compose files and values for the optional operator SSH gate ("ops_dir": "/abs/dir").

    The directory holds ssh_config, id_ed25519, known_hosts, token and audit/ (docs/self-host.md).
    """
    ops_dir = config.get("ops_dir")
    if ops_dir is None or Path(config["compose_file"]).name != "docker-compose.krypton.yml":
        return [], {}
    path = Path(ops_dir) if type(ops_dir) is str else None
    if path is None or not path.is_absolute() or not all((path / name).is_file() for name in ("ssh_config", "token")) or not (path / "audit").is_dir():
        raise ValueError("ops_dir must be an absolute directory with ssh_config, token and audit/")
    return ["-f", str(Path(config["compose_file"]).with_name("docker-compose.krypton-ops.yml"))], {"KRYPTON_OPS_DIR": str(path)}


WATCH_SECONDS = 15


def watch(compose, services, should_stop, run=command, sleep=time.sleep):
    """Krypton fork: returns once any core service stops running (crash or OOM) or on stop.

    Docker restart policies stay banned (they would bypass the policy gate), so the launcher
    loop itself brings a crashed service back: the caller re-runs the gate, then `up -d`, which
    only starts what is not running. Returns the services found not running. Only services that
    were running at the first check are watched, so one that never starts cannot spin the loop.
    """
    watched = None
    while not should_stop():
        try:
            running = set(run([*compose, "ps", "--status", "running", "--services"]).split())
        except (subprocess.SubprocessError, OSError):
            running = None  # A failed check is not a crash: keep everything running, look again.
        if running is not None:
            if watched is None:
                watched = [service for service in services if service in running]
            down = [service for service in watched if service not in running]
            if down:
                return down
        sleep(WATCH_SECONDS)
    return []


def launch(config):
    files, overrides = public_mode(config)
    memory_files = memory_mode(config)
    ops_files, ops_overrides = ops_mode(config)
    # Shell values take precedence over --env-file during Compose interpolation.
    os.environ.update({**overrides, **ops_overrides})
    compose = ["docker", "compose", "--project-name", config["project"], "--env-file", config["env_file"], "-f", config["compose_file"], *files, *memory_files, *ops_files]
    model = json.loads(command([*compose, "config", "--format", "json"]))
    for service in model["services"].values():
        if service.get("restart") != "no":
            raise ValueError("Every candidate service must use restart=no")
    if command(["docker", "info", "--format", "{{.LiveRestoreEnabled}}"]).strip() != "false":
        raise ValueError("Live restore is unsupported")
    previous_file = Path("/run/krypton-launcher/epoch.json")
    previous = json.loads(previous_file.read_text()) if previous_file.exists() else None
    stopping = False

    def stop(_signum, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        command([*compose, "up", "-d", "--no-deps", "--pull", "never", "postgres", "data-init"])
        command([*compose, "wait", "data-init"])
        command([*compose, "up", "-d", "--no-deps", "--pull", "never", "--wait", "postgres"])
        while not stopping:
            current = epoch()
            verify_epoch(current, previous)
            apply_and_verify(config["rules"])
            if epoch() != current:
                raise ValueError("Docker lifecycle changed during gate")
            # No auto-restart is permitted, including containers created outside Compose.
            ids = command(["docker", "ps", "-aq"]).split()
            if ids:
                for info in json.loads(command(["docker", "inspect", *ids])):
                    labels = info.get("Config", {}).get("Labels") or {}
                    relevant = labels.get("com.docker.compose.project") == config["project"] or labels.get("krypton.managed") == "true" or labels.get("krypton.admission") == "reserved"
                    if relevant and info.get("HostConfig", {}).get("RestartPolicy", {}).get("Name") != "no":
                        raise ValueError("Unsafe managed restart policy")
            release_quarantine()
            invocation = str(uuid.uuid4())
            print(f"Policy verified gate={invocation} daemon={current['daemon']} policy={current['policy']}", flush=True)
            command([*compose, "up", "-d", "--no-deps", "--pull", "never", "supervisor"])
            if epoch() != current:
                raise ValueError("Docker lifecycle changed during supervisor start")
            previous_file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            previous_file.write_text(json.dumps(current))
            os.chmod(previous_file, 0o600)
            previous = current
            if memory_files:
                # api and worker read the generated key at startup; first boot downloads embeddings.
                command([*compose, "up", "-d", "--no-deps", "--pull", "never", "--wait", "--wait-timeout", "300", "supermemory"])
            command([*compose, "up", "-d", "--no-deps", "--pull", "never", "--wait", "--wait-timeout", "90", "api"])
            command([*compose, "up", "-d", "--no-deps", "--pull", "never", "--wait", "--wait-timeout", "90", "worker", "web", "caddy", *(["memory-gate"] if memory_files else []), *(["ops-gate"] if ops_files else [])])
            if memory_files:
                # The relays join the api and worker network namespaces, so they start after them.
                command([*compose, "up", "-d", "--no-deps", "--pull", "never", "--wait", "--wait-timeout", "30", "memory-relay-api", "memory-relay-worker"])
            supervisor = command([*compose, "ps", "-q", "supervisor"]).strip()
            if not supervisor:
                raise ValueError("Supervisor identity unavailable")
            # Krypton fork: any core service exiting (not only the supervisor) restarts the loop.
            memory_core = ["memory-gate", "supermemory", "memory-relay-api", "memory-relay-worker"]
            core = ["supervisor", "api", "worker", "web", "caddy", *(memory_core if memory_files else []), *(["ops-gate"] if ops_files else [])]
            down = watch(compose, core, lambda: stopping)
            if down:
                print(f"Restarting stopped services: {' '.join(down)}", flush=True)
            if not stopping:
                time.sleep(1)
    finally:
        memory_services = ["memory-relay-api", "memory-relay-worker", "memory-gate", "supermemory"]
        services = [*(memory_services[:2] if memory_files else []), "worker", "api", "supervisor", "web", "caddy", *(memory_services[2:] if memory_files else []), *(["ops-gate"] if ops_files else [])]
        subprocess.run([*compose, "stop", "--timeout", "15", *services], capture_output=True, timeout=90)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    args = parser.parse_args()
    try:
        launch(json.loads(Path(args.config).read_text()))
    except Exception as error:
        raise SystemExit(f"Launcher refused: {type(error).__name__}") from None
