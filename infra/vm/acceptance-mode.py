#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: separate synthetic acceptance state.
"""Sequentially reuse the sole supervisor with a separate fixture DB and home volume."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess


def run(args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=120).stdout


def main(action):
    base = Path("/opt/krypton-candidate")
    config_path = base / "launcher.json"
    config = json.loads(config_path.read_text())
    run(["systemctl", "stop", "krypton-candidate.service"])
    # A fixture must not inherit active owner computers or silently discard them.
    if run(["docker", "ps", "-q", "--filter", "label=krypton.managed=true"]).strip():
        raise ValueError("Stop computers through the native app before switching state")
    if action == "enter":
        if config["compose_file"] != str(base / "compose/docker-compose.krypton.yml"):
            raise ValueError("Already in acceptance mode")
        run(["docker", "exec", "krypton-candidate-postgres-1", "createdb", "-U", "krypton", "krypton_task5_acceptance"])
        model = json.loads(run(["docker", "compose", "--env-file", config["env_file"], "-f", config["compose_file"], "config", "--format", "json"]))
        replacements = {key: secrets.token_hex(32) for key in ("BETTER_AUTH_SECRET", "ENCRYPTION_KEY", "SCREEN_PROXY_SECRET", "SANDBOX_SUPERVISOR_TOKEN")}
        for name, service in model["services"].items():
            env = service.get("environment", {})
            for key, value in replacements.items():
                if env.get(key):
                    env[key] = value
            if name in ("api", "worker"):
                env["DATABASE_URL"] = env["DATABASE_URL"].rsplit("/", 1)[0] + "/krypton_task5_acceptance"
                env["SIGNUP_ALLOWLIST"] = ""
                env["SIGNUPS_ENABLED"] = "true"
        model["volumes"]["appdata"]["name"] = "krypton-candidate-acceptance-appdata"
        target = base / "acceptance-compose.json"
        with target.open("x") as handle:
            os.chmod(target, 0o600)
            json.dump(model, handle)
        config["compose_file"] = str(target)
    else:
        if config["compose_file"] != str(base / "acceptance-compose.json"):
            raise ValueError("Not in acceptance mode")
        config["compose_file"] = str(base / "compose/docker-compose.krypton.yml")
    config_path.write_text(json.dumps(config, indent=2))
    os.chmod(config_path, 0o600)
    run(["systemctl", "reset-failed", "krypton-candidate.service"])
    run(["systemctl", "start", "krypton-candidate.service"])
    print(f"Acceptance mode {action}; sole supervisor remains policy gated")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("enter", "leave"))
    try:
        main(parser.parse_args().action)
    except Exception as error:
        raise SystemExit(f"Acceptance switch refused: {type(error).__name__}") from None
