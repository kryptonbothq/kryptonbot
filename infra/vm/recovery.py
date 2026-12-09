#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: supervised private deployment.
"""Dedicated-guest Docker ExecStartPre: isolate and quiesce owned survivors.

Uses current containerd task IDs, never a cached PID or a broad process kill.
Unknown tasks block Docker recovery and remain untouched behind quarantine.
"""
import argparse
import json
from pathlib import Path
import re
import shlex
import subprocess
import time

QUARANTINE = ["-i", "krypt-c+", "-m", "comment", "--comment", "krypton-recovery", "-j", "DROP"]


def command(args):
    result = subprocess.run(args, check=True, text=True, capture_output=True, timeout=30)
    return result.stdout


def quarantine(run=command):
    run(["modprobe", "br_netfilter"])
    run(["sysctl", "-w", "net.bridge.bridge-nf-call-iptables=1", "net.bridge.bridge-nf-call-ip6tables=1"])
    for tool in ("ip6tables", "iptables"):
        for chain in ("INPUT", "FORWARD"):
            # Prepend even if another copy exists: never trust a shadowed rule.
            run([tool, "-w", "-I", chain, "1", *QUARANTINE])
            rows = [shlex.split(line) for line in run([tool, "-w", "-S", chain]).splitlines() if line.startswith("-A ")]
            if not rows or rows[0] != ["-A", chain, *QUARANTINE]:
                raise ValueError("Unverified recovery quarantine")
    for key in ("net.bridge.bridge-nf-call-iptables", "net.bridge.bridge-nf-call-ip6tables"):
        if run(["sysctl", "-n", key]).strip() != "1":
            raise ValueError("Unverified bridge quarantine")
    print("Recovery gate: independently verified IPv4/IPv6 quarantine", flush=True)


def tasks(run=command):
    rows = run(["ctr", "--namespace", "moby", "tasks", "list"]).splitlines()
    if not rows or rows[0].split() != ["TASK", "PID", "STATUS"]:
        raise ValueError("Unknown containerd inventory")
    result = []
    for row in rows[1:]:
        fields = row.split()
        if len(fields) != 3 or not re.fullmatch(r"[0-9a-f]{64}", fields[0]) or not fields[1].isdigit():
            raise ValueError("Unknown containerd task")
        identity, pid, status = fields
        if status not in ("RUNNING", "PAUSED", "STOPPED"):
            raise ValueError("Unknown containerd state")
        if status != "STOPPED":
            if int(pid) <= 1:
                raise ValueError("Invalid containerd PID")
            result.append((identity, int(pid)))
    return result


def owned_task(identity, pid, config, run=command, root=Path("/")):
    directory = root / "var/lib/docker/containers" / identity
    metadata = json.loads((directory / "config.v2.json").read_text())
    host = json.loads((directory / "hostconfig.json").read_text())
    if metadata.get("ID") != identity or host.get("RestartPolicy", {}).get("Name") != "no":
        raise ValueError("Unknown identity or unsafe restart policy")
    labels = metadata.get("Config", {}).get("Labels") or {}
    service = labels.get("com.docker.compose.service")
    name = metadata.get("Name", "")
    if (labels.get("com.docker.compose.project") == config["project"]
            and service in config["images"]
            and metadata.get("Image") == config["images"][service]
            and name == f"/{config['project']}-{service}-1"):
        kind = service
    elif (labels.get("krypton.managed") == "true"
            and labels.get("krypton.botId") and labels.get("krypton.spaceId")
            and metadata.get("Image") == config["computer_image"]
            and name == "/krypton-bot-" + (re.sub(r"[^a-zA-Z0-9_.-]", "", labels["krypton.botId"])[:40] or "box")):
        kind = "computer"
    else:
        raise ValueError("Unowned containerd survivor; operator investigation required")
    current = json.loads(run(["ctr", "--namespace", "moby", "containers", "info", identity]))
    if (current.get("ID") != identity or current.get("Runtime", {}).get("Name") != "io.containerd.runc.v2"
            or current.get("Spec", {}).get("linux", {}).get("cgroupsPath") != f"system.slice:docker:{identity}"):
        raise ValueError("Containerd identity mismatch")
    if (root / f"proc/{pid}/cgroup").read_text().strip() != f"0::/system.slice/docker-{identity}.scope":
        raise ValueError("Current process identity mismatch")
    return kind


def recover(config, run=command, root=Path("/")):
    quarantine(run)
    # Inspect durable restart authority BEFORE Docker can automatically start
    # stopped targets or reservation markers, not just currently running tasks.
    directory = root / "var/lib/docker/containers"
    for entry in directory.iterdir():
        if not entry.is_dir() or not re.fullmatch(r"[0-9a-f]{64}", entry.name):
            raise ValueError("Unknown durable Docker inventory")
        metadata = json.loads((entry / "config.v2.json").read_text())
        host = json.loads((entry / "hostconfig.json").read_text())
        if metadata.get("ID") != entry.name or host.get("RestartPolicy", {}).get("Name") != "no":
            raise ValueError("Unsafe durable restart policy")
    survivors = tasks(run)
    # Validate the entire set before touching any survivor, including unknown apps.
    verified = [(owned_task(identity, pid, config, run, root), identity, pid) for identity, pid in survivors]
    verified.sort(key=lambda item: item[0] != "supervisor")
    print(f"Recovery gate: verified {len(verified)} current owned survivors", flush=True)
    for kind, identity, pid in verified:
        # Re-read both authorities immediately before an ID-scoped containerd kill.
        if (identity, pid) not in tasks(run):
            raise ValueError("Task identity changed during recovery")
        owned_task(identity, pid, config, run, root)
        print(f"Recovery gate: quiescing {kind} {identity[:12]}", flush=True)
        run(["ctr", "--namespace", "moby", "tasks", "kill", "--signal", "SIGKILL", "--all", identity])
    # A new task, failed kill, or ambiguous inventory must prevent daemon startup.
    for attempt in range(20):
        remaining = tasks(run)
        if not remaining:
            print("Recovery gate: quarantine active; no containerd survivors", flush=True)
            return
        if any(identity not in {item[1] for item in verified} for identity, _ in remaining):
            break
        time.sleep(0.1)
    raise ValueError("Containerd survivors remain; Docker recovery blocked")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    args = parser.parse_args()
    try:
        recover(json.loads(Path(args.config).read_text()))
    except Exception as error:
        # Do not echo command stdout, metadata, environment, or secret files.
        raise SystemExit(f"Recovery gate refused: {type(error).__name__}") from None
