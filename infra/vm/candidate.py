#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: supervised private deployment.
"""Initialize and install a private candidate on a dedicated Linux Docker guest.

Settings are read from an operator-owned mode-0600 JSON file. Never print secrets.
Initialization is intentionally non-overwriting; upgrades require explicit review.
"""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import stat
import subprocess


def write_private(path, text):
    with path.open("x", encoding="utf-8", newline="\n") as handle:
        os.chmod(path, 0o600)
        handle.write(text)


def initialize(directory, settings):
    # Every install ships the built-in Supermemory server (owner ruling, October 2026).
    for key in ("app_image", "computer_image", "postgres_image", "caddy_image", "supermemory_image"):
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", settings[key]):
            raise ValueError("Only immutable local image IDs are accepted")
    if not re.fullmatch(r"[A-Za-z0-9._+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", settings["owner_email"]):
        raise ValueError("Invalid owner email")
    port = settings["port"]
    if type(port) is not int or not 1024 <= port <= 65535 or port == 8080:
        raise ValueError("Use a separate unprivileged candidate port")
    directory.mkdir(mode=0o700)
    secret_dir = directory / "secrets"
    secret_dir.mkdir(mode=0o700)
    generated = {}
    for key in ("POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD", "BETTER_AUTH_SECRET", "ENCRYPTION_KEY", "SANDBOX_SUPERVISOR_TOKEN", "SCREEN_PROXY_SECRET", "OWNER_PASSWORD"):
        generated[key] = secrets.token_hex(32)
        write_private(secret_dir / f"{key.lower()}.secret", generated[key] + "\n")
    environment = {key: value for key, value in generated.items() if key != "OWNER_PASSWORD"}
    environment.update({
        "KRYPTON_APP_IMAGE": settings["app_image"],
        "KRYPTON_COMPUTER_IMAGE": settings["computer_image"],
        "KRYPTON_POSTGRES_IMAGE": settings["postgres_image"],
        "KRYPTON_CADDY_IMAGE": settings["caddy_image"],
        "KRYPTON_SUPERMEMORY_IMAGE": settings["supermemory_image"],
        "KRYPTON_OWNER_EMAIL": settings["owner_email"],
        "KRYPTON_ORIGIN": f"https://localhost:{port}",
        "KRYPTON_CANDIDATE_PORT": str(port),
        "KRYPTON_BOOTSTRAP_SIGNUPS": "true",
    })
    write_private(directory / "candidate.env", "".join(f"{key}={value}\n" for key, value in environment.items()))
    config = {
        "project": "krypton-candidate",
        "images": {**{name: settings["app_image"] for name in ("supervisor", "api", "worker", "web", "data-init")}, "postgres": settings["postgres_image"], "caddy": settings["caddy_image"], "supermemory": settings["supermemory_image"]},
        "computer_image": settings["computer_image"],
        "env_file": str(directory / "candidate.env"),
        "compose_file": str(directory / "compose/docker-compose.krypton.yml"),
        "rules": str(directory / "compose/restrict-computer-egress.sh"),
        "memory": "supermemory",
    }
    write_private(directory / "launcher.json", json.dumps(config, indent=2) + "\n")


def install(directory, source):
    if os.geteuid() != 0 or str(directory) != "/opt/krypton-candidate":
        raise ValueError("Install as root at /opt/krypton-candidate in the dedicated guest")
    config = json.loads((directory / "launcher.json").read_text())
    for unit in ("krypton-candidate.service", "krypton-computer-egress.service"):
        state = subprocess.run(["systemctl", "show", unit, "-p", "LoadState", "--value"], check=True, capture_output=True, text=True).stdout.strip()
        if state != "not-found":
            raise ValueError("Reserved unit already exists")
    dropin = Path("/etc/systemd/system/docker.service.d/50-krypton-recovery.conf")
    if dropin.exists():
        raise FileExistsError("Recovery hook already installed")
    ids = subprocess.run(["docker", "ps", "-q"], check=True, capture_output=True, text=True).stdout.strip()
    if ids:
        raise ValueError("Stop owned work and investigate other running containers before installation")
    for name in ("compose", "vm"):
        (directory / name).mkdir(mode=0o755)
    for name in ("docker-compose.krypton.yml", "Caddyfile.krypton", "docker-compose.krypton-public.yml", "Caddyfile.krypton-public", "docker-compose.krypton-memory.yml", "Caddyfile.krypton-memory", "docker-compose.krypton-ops.yml", "restrict-computer-egress.sh"):
        shutil.copyfile(source / "infra/compose" / name, directory / "compose" / name)
        os.chmod(directory / "compose" / name, 0o644)
    for name in ("launcher.py", "recovery.py"):
        shutil.copyfile(source / "infra/vm" / name, directory / "vm" / name)
        os.chmod(directory / "vm" / name, 0o755)
    # Parse configuration without outputting its expanded secrets.
    subprocess.run(["docker", "compose", "--env-file", config["env_file"], "-f", config["compose_file"], "config", "--quiet"], check=True)
    subprocess.run(["bash", config["rules"], "--install"], check=True)
    dropin.parent.mkdir(exist_ok=True)
    with dropin.open("x") as handle:
        handle.write("# Krypton dedicated guest recovery gate\n[Service]\nExecStartPre=/usr/bin/python3 /opt/krypton-candidate/vm/recovery.py --config /opt/krypton-candidate/launcher.json\n")
    unit = Path("/etc/systemd/system/krypton-candidate.service")
    with unit.open("x") as handle:
        handle.write("""# Krypton dedicated guest supervised launcher
[Unit]
Description=Krypton private candidate policy-first launcher
BindsTo=docker.service
PartOf=docker.service
Requires=krypton-computer-egress.service
After=docker.service krypton-computer-egress.service
StartLimitIntervalSec=120
StartLimitBurst=3

[Service]
Type=simple
ExecStart=/usr/bin/python3 /opt/krypton-candidate/vm/launcher.py --config /opt/krypton-candidate/launcher.json
Restart=on-failure
RestartSec=3
TimeoutStopSec=100
RuntimeDirectory=krypton-launcher
RuntimeDirectoryMode=0700
RuntimeDirectoryPreserve=yes
UMask=0077

[Install]
WantedBy=docker.service
""")
    subprocess.run(["systemctl", "daemon-reload"], check=True)
    subprocess.run(["systemctl", "enable", "krypton-candidate.service"], check=True)
    print("Installed. Start with systemctl start krypton-candidate.service; bootstrap privately.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("initialize", "install"))
    parser.add_argument("--directory", type=Path, default=Path("/opt/krypton-candidate"))
    parser.add_argument("--settings", type=Path)
    parser.add_argument("--source", type=Path)
    args = parser.parse_args()
    try:
        if args.action == "initialize":
            if not args.settings or stat.S_IMODE(args.settings.stat().st_mode) != 0o600:
                raise ValueError("Settings require mode 0600")
            settings = json.loads(args.settings.read_text())
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", settings["port"]))
            initialize(args.directory, settings)
        else:
            install(args.directory, args.source.resolve(strict=True))
    except Exception as error:
        raise SystemExit(f"Candidate operation refused: {type(error).__name__}") from None
