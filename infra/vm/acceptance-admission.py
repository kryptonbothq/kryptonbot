#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: durable uncertain-admission acceptance.
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import time

BASE = Path("/opt/krypton-candidate")
Native = runpy.run_path("/home/krypton/acceptance-native.py")["Native"]


def run(args):
    return subprocess.check_output(args, text=True).strip()


def main():
    config = json.loads((BASE / "launcher.json").read_text())
    assert config["compose_file"].endswith("acceptance-compose.json")
    state = json.loads((BASE / "acceptance-state.json").read_text())
    first, other = state["bots"][0], state["bots"][2]
    api = Native(state["users"][1]["cookie"])
    api.rpc("computer/stop", {"botId": other["id"]})
    info = json.loads(run(["docker", "inspect", "krypton-bot-" + first["id"]]))[0]
    assert info["State"]["Running"]
    space = info["Config"]["Labels"]["krypton.spaceId"]
    bot = "task5-uncertain-reservation"
    name = "krypton-admission-" + hashlib.sha256(json.dumps([bot, space], separators=(",", ":")).encode()).hexdigest()[:32]
    marker = run(["docker", "create", "--name", name, "--restart=no", "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges:true", "--label", "krypton.admission=reserved", "--label", "krypton.reservedBotId=" + bot, "--label", "krypton.reservedSpaceId=" + space, "--label", "krypton.reservedTargetName=krypton-bot-" + bot, config["computer_image"], "true"])
    try:
        api.rpc("computer/boot", {"botId": other["id"]}, expected=429)
        started = run(["docker", "inspect", "--format", "{{.State.StartedAt}}", "krypton-candidate-supervisor-1"])
        run(["docker", "stop", "krypton-candidate-supervisor-1"])
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            current = json.loads(run(["docker", "inspect", "krypton-candidate-supervisor-1"]))[0]
            if current["State"]["StartedAt"] != started and current["State"].get("Health", {}).get("Status") == "healthy":
                break
            time.sleep(1)
        else:
            raise AssertionError("Gated supervisor restart did not recover")
        api.rpc("computer/boot", {"botId": other["id"]}, expected=429)
        assert run(["docker", "inspect", "--format", "{{.State.Status}}", marker]) == "created"
        assert not run(["docker", "ps", "-aq", "--filter", "name=^/krypton-bot-" + bot + "$"])
        print("PASS uncertain durable reservation retains global capacity across gated supervisor restart", flush=True)
    finally:
        # This exact synthetic target never existed; the fixture operator can release it.
        run(["docker", "rm", marker])
    assert api.rpc("computer/boot", {"botId": other["id"]})["state"] == "running"
    print("PASS capacity returns only after exact confirmed-absent fixture reservation cleanup")


if __name__ == "__main__":
    main()
