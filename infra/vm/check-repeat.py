#!/usr/bin/env python3
"""Live retry regression: the guest must keep its PID and boot identity."""
import argparse
import json
import pathlib
import subprocess
import sys

from provision import validate
from verify import guest

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--config", type=pathlib.Path, required=True)
args = parser.parse_args()
config = validate(json.loads(args.config.read_text()))


def identity():
    pid = subprocess.check_output(["systemctl", "show", "krypton-kvm", "--value", "-p", "MainPID"], text=True).strip()
    return pid, guest(config, "cat /proc/sys/kernel/random/boot_id").strip()


before = identity()
subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("provision.py")),
                "--config", str(args.config), "--apply"], check=True)
after = identity()
if before != after:
    raise SystemExit(f"FAIL: repeat changed guest identity: {before} -> {after}")
print("PASS: repeat verified base checksum and retained guest PID and boot identity")
