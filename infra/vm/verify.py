#!/usr/bin/env python3
"""Host-side acceptance checks. Reboot only when --reboot is explicit."""
import argparse
import ipaddress
import json
import pathlib
import shlex
import socket
import socketserver
import subprocess
import threading
import time
import urllib.error
import urllib.request

from provision import NAME, validate


def guest(config, command, input_text=None):
    target = pathlib.Path(config["target"])
    return subprocess.run(["ssh", "-i", str(target / "secrets/operator_ed25519"),
                           "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
                           "-o", "StrictHostKeyChecking=yes", "-o",
                           "UserKnownHostsFile=" + str(target / "secrets/known_hosts"),
                           "-p", str(config["ssh_port"]), "krypton@127.0.0.1", command],
                          input=input_text, text=True, capture_output=True, check=True).stdout


def agent(command, arguments=None):
    with socket.socket(socket.AF_UNIX) as sock:
        sock.settimeout(20)
        sock.connect("/run/krypton-kvm/agent.sock")
        # guest-sync-delimited discards any stale bytes from a previous client.
        sync_id = int(time.time_ns() % 2**53)
        sync = {"execute": "guest-sync-delimited", "arguments": {"id": sync_id}}
        sock.sendall(b"\xff" + (json.dumps(sync) + "\n").encode())
        stream = sock.makefile("rb")
        while True:
            line = stream.readline()
            if not line:
                raise RuntimeError("Guest agent closed during sync")
            if b"\xff" in line:
                response = json.loads(line.split(b"\xff")[-1])
                if response.get("return") == sync_id:
                    break
        request = {"execute": command}
        if arguments:
            request["arguments"] = arguments
        sock.sendall((json.dumps(request) + "\n").encode())
        if command == "guest-shutdown":
            return "requested"
        response = json.loads(stream.readline())
        if "error" in response:
            raise RuntimeError(response["error"])
        return response["return"]


class Canary(socketserver.BaseRequestHandler):
    def handle(self):
        self.request.sendall(b"host canary\n")


def verify(config):
    evidence = {}
    baseline = guest(config, "sudo python3 -", '''import json, os, pathlib, subprocess
def command(*args):
    return subprocess.check_output(args, text=True).strip()
assert pathlib.Path('/var/lib/krypton-vm-ready').is_file()
version = command('docker', 'version', '--format', '{{.Server.Version}}')
assert int(version.split('.')[0]) >= 26
command('iptables', '-S', 'DOCKER-USER')
assert command('systemctl', 'is-active', 'docker', 'qemu-guest-agent') == 'active\\nactive'
assert command('systemctl', 'is-enabled', 'fstrim.timer') == 'enabled'
assert os.cpu_count() == 6
assert int(command('blockdev', '--getsize64', '/dev/vda')) == 171798691840
ssh = command('sshd', '-T')
assert 'passwordauthentication no' in ssh and 'permitrootlogin no' in ssh
assert 'kbdinteractiveauthentication no' in ssh
print(json.dumps(dict(docker=version, cloud_init=command('cloud-init', 'status'),
 trim=command('fstrim', '-av'), boot_id=pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip(),
 swap=command('swapon', '--show'), cpus=os.cpu_count(), disk_bytes=171798691840)))
''')
    evidence["guest"] = json.loads(baseline)
    evidence["agent_version"] = agent("guest-info")["version"]
    agent("guest-ping")
    evidence["agent_trim"] = agent("guest-fstrim", {"minimum": 0})
    addresses = json.loads(subprocess.check_output(["ip", "-j", "-4", "address"], text=True))
    public = [entry["local"] for interface in addresses for entry in interface["addr_info"]
              if ipaddress.ip_address(entry["local"]).is_global]
    if not public:
        raise RuntimeError("Need an actual outer-host public IPv4 address for canary test")
    with socketserver.ThreadingTCPServer(("0.0.0.0", 0), Canary) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        canary_port = server.server_address[1]
        with socket.create_connection(("127.0.0.1", canary_port), timeout=3):
            pass
        probes = [(public[0], canary_port), (config["dashboard_bind"], canary_port),
                  ("10.0.2.2", canary_port), ("10.0.2.2", 22),
                  (config["ingress_ipv4"], 80), ("10.1.0.1", 80),
                  ("192.168.0.1", 80), ("169.254.169.254", 80), ("100.100.100.200", 80),
                  ("::1", canary_port), ("fd00::1", 80), ("fe80::1", 80),
                  ("2606:4700:4700::1111", 443)]
        code = '''import json, socket, urllib.request
probes = PROBES
results = []
for address, port in probes:
    try:
        connection = socket.create_connection((address, port), timeout=3)
    except OSError:
        results.append(dict(address=address, port=port, blocked=True))
    else:
        connection.close()
        results.append(dict(address=address, port=port, blocked=False))
assert all(result['blocked'] for result in results), results
resolved = socket.gethostbyname('cloud-images.ubuntu.com')
with urllib.request.urlopen('https://cloud-images.ubuntu.com/noble/current/SHA256SUMS', timeout=20) as response:
    assert response.status == 200 and response.read(128)
print(json.dumps(dict(probes=results, dns=resolved, public_https=True)))
'''.replace("PROBES", repr(probes))
        evidence["network"] = json.loads(guest(config, "python3 -", code))
        server.shutdown()
    ceilings = subprocess.check_output(["systemctl", "show", NAME, "-p", "CPUQuotaPerSecUSec",
                                        "-p", "MemoryHigh", "-p", "MemoryMax", "-p", "MemorySwapMax",
                                        "-p", "CPUWeight", "-p", "IOWeight", "-p", "User"], text=True)
    properties = dict(line.split("=", 1) for line in ceilings.strip().splitlines())
    assert properties == dict(CPUQuotaPerSecUSec="6s", MemoryHigh="18253611008",
                              MemoryMax="19327352832", MemorySwapMax="0", CPUWeight="25",
                              IOWeight="25", User="qemukrypton"), properties
    evidence["ceilings"] = properties
    # Deny chains' counters should corroborate the guest's unreachable-host results.
    evidence["firewall_counters"] = subprocess.check_output(
        ["iptables", "-nvxL", "TB_VM_EGRESS"], text=True)
    return evidence


def verify_ingress(config, container):
    """Short-lived fixed-body canary, removed in finally; never serves guest files."""
    code = ("from http.server import HTTPServer,BaseHTTPRequestHandler; "
            "exec('class Handler(BaseHTTPRequestHandler):\\n"
            " def do_GET(self):\\n  self.send_response(200)\\n"
            "  self.end_headers()\\n  self.wfile.write(b\"krypton-ingress-canary\")\\n'); "
            "HTTPServer(('0.0.0.0',8080),Handler).serve_forever()")
    command = shlex.join(["sudo", "systemd-run", "--unit=krypton-vm-ingress-probe",
                          "--property=RuntimeMaxSec=60", "--property=MemoryMax=64M",
                          "--property=CPUQuota=10%", "--uid=krypton", "/usr/bin/python3", "-c", code])
    url = f"http://{config['dashboard_bind']}:{config['dashboard_port']}/"
    listeners = guest(config, "ss -H -lnt 'sport = :8080'").strip()
    if listeners:
        raise RuntimeError("Guest port 8080 already occupied; refusing canary")
    guest(config, command)
    try:
        # systemd-run returns before the Python process has opened its listener.
        guest(config, "python3 -", '''import socket, time
for attempt in range(50):
    try:
        connection = socket.create_connection(('127.0.0.1', 8080), timeout=1)
        connection.close()
        break
    except OSError:
        time.sleep(0.1)
else:
    raise RuntimeError('Ingress canary never started')
''')
        # The loopback-host attempt must be rejected even though the guest listener exists.
        try:
            urllib.request.urlopen(url, timeout=3)
        except (urllib.error.URLError, OSError):
            host_blocked = True
        else:
            raise RuntimeError("Host-local source unexpectedly admitted to dashboard")
        body = subprocess.check_output(["docker", "exec", container, "wget", "-q", "-T", "5", "-O", "-", url], text=True)
        if body != "krypton-ingress-canary":
            raise RuntimeError("Ingress source failed to reach guest canary")
        return dict(ingress_allowed=True, host_local_blocked=host_blocked)
    finally:
        guest(config, "sudo systemctl stop krypton-vm-ingress-probe")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=pathlib.Path, required=True)
    parser.add_argument("--reboot", action="store_true")
    parser.add_argument("--ingress-container", help="Explicit existing ingress container; run bounded canary via docker exec")
    args = parser.parse_args()
    config = validate(json.loads(args.config.read_text()))
    evidence = verify(config)
    if args.reboot:
        old_boot = evidence["guest"]["boot_id"]
        agent("guest-shutdown", {"mode": "reboot"})
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            try:
                boot_id = guest(config, "cat /proc/sys/kernel/random/boot_id").strip()
                if boot_id != old_boot:
                    break
            except subprocess.CalledProcessError:
                pass
            time.sleep(2)
        else:
            raise RuntimeError("Guest failed to reboot within 120 seconds")
        evidence["after_reboot"] = verify(config)
        assert evidence["after_reboot"]["guest"]["boot_id"] != old_boot
    if args.ingress_container:
        evidence["ingress"] = verify_ingress(config, args.ingress_container)
    print(json.dumps(evidence, indent=2))


if __name__ == "__main__":
    main()
