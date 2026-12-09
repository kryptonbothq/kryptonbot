#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: protected built-adapter acceptance driver.
import argparse
import json
from pathlib import Path
import subprocess

BASE = Path("/opt/krypton-candidate")


def run(args):
    return subprocess.check_output(args, text=True)


def main(stage):
    config = json.loads((BASE / "launcher.json").read_text())
    assert config["compose_file"].endswith("acceptance-compose.json")
    state = json.loads((BASE / "acceptance-state.json").read_text())
    bots = [state["bots"][index]["id"] for index in (0, 2)]
    peers, targets, homes = [], [["169.254.169.254", 80], ["10.0.0.1", 80], ["192.168.0.1", 80], ["fd00::1", 80], ["fe80::1", 80], ["::ffff:169.254.169.254", 80]], []
    for index, bot in enumerate(bots):
        info = json.loads(run(["docker", "inspect", "krypton-bot-" + bot]))[0]
        host = info["HostConfig"]
        assert info["State"]["Running"] and host["RestartPolicy"]["Name"] == "no"
        assert host["NanoCpus"] == 2_000_000_000 and host["Memory"] == 2 * 1024**3 and host["PidsLimit"] == 2048
        assert not host.get("CapAdd") and "ALL" in host["CapDrop"]
        assert host["Privileged"] is False
        assert all("docker.sock" not in mount["Destination"] for mount in info["Mounts"])
        home = next(mount for mount in info["Mounts"] if mount["Destination"] == "/home/krypton")
        configured = next(mount for mount in host["Mounts"] if mount["Target"] == "/home/krypton")
        homes.append(home["Source"] + configured.get("VolumeOptions", {}).get("Subpath", ""))
        for network in info["NetworkSettings"]["Networks"].values():
            peers.append({"index": index, "ip": network["IPAddress"]})
            targets.append([network["Gateway"], 22])
    assert homes[0] != homes[1]
    print("PASS actual 2 CPU/2 GiB/2048 PID ceilings; no capabilities/socket/privilege; distinct homes", flush=True)
    for service, port in (("api", 3100), ("postgres", 5432), ("supervisor", 7091)):
        info = json.loads(run(["docker", "inspect", "krypton-candidate-" + service + "-1"]))[0]
        for network in info["NetworkSettings"]["Networks"].values():
            targets.append([network["IPAddress"], port])
    source = Path("/home/krypton/acceptance-adapter.mjs").read_text()
    fixture = {"stage": stage, "bots": bots, "peers": peers, "targets": targets}
    result = subprocess.run(["docker", "exec", "-i", "-w", "/app", "krypton-candidate-api-1", "node", "--import", "tsx", "--input-type=module"], input="globalThis.fixture=" + json.dumps(fixture) + ";\n" + source, text=True, capture_output=True, timeout=300)
    log = BASE / ("acceptance-adapter-" + stage + ".log")
    log.write_text(result.stdout + result.stderr)
    print(result.stdout + result.stderr)
    raise SystemExit(result.returncode)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("setup", "verify"))
    main(parser.parse_args().stage)
