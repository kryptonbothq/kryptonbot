#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: controlled dedicated-guest crash test.
"""Requires the two synthetic native computers; never run on a shared daemon."""
import importlib.util
import argparse
import json
from pathlib import Path
import subprocess
import time

BASE = Path("/opt/krypton-candidate")


def run(args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=120).stdout


def invocation(unit):
    return run(["systemctl", "show", unit, "-p", "InvocationID", "--value"]).strip()


def main(stopped_policy=False):
    config = json.loads((BASE / "launcher.json").read_text())
    assert config["compose_file"] == str(BASE / "acceptance-compose.json"), "Synthetic state required"
    spec = importlib.util.spec_from_file_location("recovery", BASE / "vm/recovery.py")
    recovery = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(recovery)
    if stopped_policy:
        name = "krypton-task5-unsafe-marker"
        identity = run(["docker", "create", "--name", name, "--restart=always", "--network=none", "--cap-drop=ALL", "--security-opt=no-new-privileges", config["computer_image"], "true"]).strip()
        before = recovery.tasks()
        try:
            try:
                recovery.recover(config)
            except ValueError as error:
                assert str(error) == "Unsafe durable restart policy"
            else:
                raise AssertionError("Unsafe stopped metadata did not block recovery")
            assert sorted(recovery.tasks()) == sorted(before), "Fail-closed check touched live tasks"
            assert run(["docker", "inspect", "--format", "{{.State.Status}}", identity]).strip() == "created"
            print("PASS stopped unsafe restart metadata blocks recovery before task actions; quarantine retained", flush=True)
        finally:
            run(["docker", "update", "--restart=no", identity])
            run(["docker", "rm", identity])
        run(["systemctl", "restart", "krypton-candidate"])
        return
    current = recovery.tasks()
    kinds = [recovery.owned_task(identity, pid, config) for identity, pid in current]
    assert kinds.count("computer") == 2 and kinds.count("supervisor") == 1
    assert len(current) == 8 and run(["docker", "info", "--format", "{{.LiveRestoreEnabled}}"]).strip() == "false"
    before = {"daemon": invocation("docker"), "policy": invocation("krypton-computer-egress"), "tasks": current}
    print("PASS exact eight owned active tasks including supervisor and two computers", flush=True)
    recovery.quarantine()
    run(["iptables", "-w", "-D", "DOCKER-USER", "-i", "krypt-c+", "-d", "10.0.0.0/8", "-j", "DROP"])
    run(["ip6tables", "-w", "-D", "FORWARD", "-i", "krypt-c+", "-j", "DROP"])
    run(["systemctl", "kill", "--kill-whom=main", "--signal=SIGKILL", "docker.service"])
    surviving = recovery.tasks()
    assert any(identity == old for identity, _ in surviving for old, _ in current), "No unexpected-crash survivor was observed"
    print("PASS unplanned daemon crash retained containerd survivors under quarantine", flush=True)
    deadline = time.monotonic() + 150
    while time.monotonic() < deadline:
        try:
            if invocation("docker") != before["daemon"] and invocation("krypton-computer-egress") != before["policy"]:
                states = json.loads(run(["docker", "inspect", "krypton-candidate-supervisor-1", "krypton-candidate-api-1"]))
                if all(item["State"].get("Health", {}).get("Status") == "healthy" for item in states):
                    break
        except subprocess.CalledProcessError:
            pass
        time.sleep(1)
    else:
        raise ValueError("Automatic gated recovery did not become healthy")
    assert not run(["docker", "ps", "-q", "--filter", "label=krypton.managed=true"]).strip(), "Computer auto-started"
    spec = importlib.util.spec_from_file_location("launcher", BASE / "vm/launcher.py")
    launcher = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(launcher)
    # Read exact current prefixes without repairing them in this assertion.
    def verify_only(args):
        if args[-1] == "--apply":
            return ""
        return run(args)
    launcher.apply_and_verify(config["rules"], verify_only)
    after = {"daemon": invocation("docker"), "policy": invocation("krypton-computer-egress"), "tasks": recovery.tasks()}
    assert all((identity, pid) not in after["tasks"] for identity, pid in current), "Old task survived recovery"
    (BASE / "acceptance-recovery.json").write_text(json.dumps({"before": before, "surviving_after_crash": surviving, "after": after}, indent=2))
    print("PASS new daemon and policy invocations; all old tasks quiesced; exact rules restored; no computer autostart", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--stopped-policy", action="store_true")
    main(parser.parse_args().stopped_policy)
