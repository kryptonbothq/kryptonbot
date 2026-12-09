#!/usr/bin/env python3
"""Create one isolated Krypton guest. No shared firewall or Docker changes."""
import argparse
import fcntl
import hashlib
import ipaddress
import json
import os
import pathlib
import pwd
import re
import shlex
import shutil
import subprocess
import sys
import urllib.request

NAME = "krypton-kvm"
USER = "qemukrypton"
IMAGE = "noble-server-cloudimg-amd64.img"
IMAGE_URL = "https://cloud-images.ubuntu.com/noble/current/"
PRIVATE = ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
           "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.168.0.0/16",
           "198.18.0.0/15", "224.0.0.0/4", "240.0.0.0/4"]


def run(*args, **kwargs):
    return subprocess.run(args, check=True, text=True, **kwargs)


def validate(config):
    required = {"target", "dashboard_bind", "ingress_ipv4", "ingress_interface",
                "dashboard_port", "ssh_port", "denied_public_cidrs"}
    if set(config) != required:
        raise ValueError("Configuration must contain exactly the documented fields")
    target = pathlib.Path(config["target"])
    if (not target.is_absolute() or target.name != NAME or len(target.parts) < 4
            or ".." in target.parts or not re.fullmatch(r"/[A-Za-z0-9_./-]+", str(target))):
        raise ValueError("Use an explicit dedicated absolute target ending in krypton-kvm")
    if target.resolve() != target:
        raise ValueError("Target and parents must not be symlinks")
    for key in ("dashboard_bind", "ingress_ipv4"):
        address = ipaddress.IPv4Address(config[key])
        if not (address in ipaddress.ip_network("172.16.0.0/12") or
                address in ipaddress.ip_network("10.0.0.0/8") or
                address in ipaddress.ip_network("192.168.0.0/16")):
            raise ValueError(f"{key} must be a specific RFC1918 address")
    if config["dashboard_bind"] == config["ingress_ipv4"]:
        raise ValueError("Ingress source and host bind must differ")
    for key in ("dashboard_port", "ssh_port"):
        if type(config[key]) is not int or not 1024 <= config[key] <= 65535:
            raise ValueError(f"{key} must be an unprivileged TCP port")
    if config["dashboard_port"] == config["ssh_port"]:
        raise ValueError("Forward ports must differ")
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,15}", config["ingress_interface"]):
        raise ValueError("Invalid ingress interface")
    if not isinstance(config["denied_public_cidrs"], list) or not config["denied_public_cidrs"]:
        raise ValueError("Explicit outer-host/public-LAN deny CIDRs required")
    for cidr in config["denied_public_cidrs"]:
        ipaddress.IPv4Network(cidr, strict=True)
    return config


def check_target(target, config):
    if target.exists():
        marker = target / "deployment.json"
        if not marker.is_file() or json.loads(marker.read_text()) != config:
            raise ValueError("Existing target is ambiguous or belongs to another deployment")


def check_host(config):
    for binary in ("qemu-system-x86_64", "qemu-img", "cloud-localds", "iptables",
                   "ip6tables", "iptables-restore", "ip6tables-restore", "systemctl", "ssh-keygen", "ip", "ss", "useradd"):
        if not shutil.which(binary):
            raise ValueError(f"Missing host dependency: {binary}")
    if not pathlib.Path("/dev/kvm").exists():
        raise ValueError("KVM unavailable")
    addresses = json.loads(run("ip", "-j", "-4", "address", capture_output=True).stdout)
    host_ips = [entry["local"] for interface in addresses for entry in interface["addr_info"]]
    if config["dashboard_bind"] not in host_ips:
        raise ValueError("Dashboard bind is not assigned to this host")
    if not any(interface["ifname"] == config["ingress_interface"] for interface in addresses):
        raise ValueError("Ingress interface does not exist")
    denied = [ipaddress.ip_network(cidr) for cidr in PRIVATE + config["denied_public_cidrs"]]
    if any(not any(ipaddress.ip_address(ip) in net for net in denied) for ip in host_ips):
        raise ValueError("Deny CIDRs do not cover every host IPv4 address")
    target = pathlib.Path(config["target"])
    check_target(target, config)
    if not target.exists():
        for tool, chain in (("iptables", "TB_VM_EGRESS"), ("ip6tables", "TB_VM_EGRESS"),
                            ("iptables", "TB_VM_INGRESS")):
            if subprocess.run([tool, "-w", "-S", chain], capture_output=True).returncode == 0:
                raise ValueError("Existing dedicated firewall chain cannot be adopted")
        for port in (config["dashboard_port"], config["ssh_port"]):
            listeners = run("ss", "-H", "-lnt", f"sport = :{port}", capture_output=True).stdout
            if listeners.strip():
                raise ValueError(f"TCP port {port} already occupied")
        try:
            pwd.getpwnam(USER)
        except KeyError:
            pass
        else:
            raise ValueError("Dedicated account already exists without deployment marker")
        for name in (NAME + ".service", NAME + "-firewall.service"):
            query = subprocess.run(["systemctl", "show", name, "--no-pager",
                                    "-p", "LoadState", "-p", "FragmentPath", "-p", "Transient"],
                                   capture_output=True, text=True)
            properties = dict(line.split("=", 1) for line in query.stdout.splitlines() if "=" in line)
            if (query.returncode != 0 or properties != {"LoadState": "not-found", "FragmentPath": "", "Transient": "no"}
                    or pathlib.Path("/etc/systemd/system", name).exists()):
                raise ValueError(f"Existing unit cannot be adopted: {name}")
        available = next(int(line.split()[1]) for line in pathlib.Path("/proc/meminfo").read_text().splitlines()
                         if line.startswith("MemAvailable:"))
        if available < 20 * 1024 * 1024 or shutil.disk_usage(target.parent).free < 180 * 1024**3:
            raise ValueError("Insufficient resource headroom")


def render(config, uid, public_key):
    target = config["target"]
    dashboard = config["dashboard_port"]
    ssh = config["ssh_port"]
    bind = config["dashboard_bind"]
    ingress = config["ingress_ipv4"]
    interface = config["ingress_interface"]
    denied = " ".join(PRIVATE + config["denied_public_cidrs"])
    qemu_args = ["/usr/bin/qemu-system-x86_64", "-name", NAME, "-machine", "q35,accel=kvm",
                 "-cpu", "host", "-smp", "6", "-m", "16G", "-display", "none", "-nodefaults",
                 "-drive", f"file={target}/disk.qcow2,if=virtio,format=qcow2,cache=none,aio=threads,discard=unmap",
                 "-drive", f"file={target}/seed.iso,media=cdrom,readonly=on",
                 "-netdev", f"user,id=net0,ipv6=off,hostfwd=tcp:127.0.0.1:{ssh}-:22,hostfwd=tcp:{bind}:{dashboard}-:8080",
                 "-device", "virtio-net-pci,netdev=net0", "-device", "virtio-serial-pci",
                 "-chardev", "socket,path=/run/krypton-kvm/agent.sock,server=on,wait=off,id=qga",
                 "-device", "virtserialport,chardev=qga,name=org.qemu.guest_agent.0",
                 "-qmp", "unix:/run/krypton-kvm/qmp.sock,server=on,wait=off",
                 "-serial", f"file:{target}/console.log"]
    deny_rules = "\n".join(f"-A TB_VM_EGRESS -d {cidr} -j REJECT" for cidr in denied.split())
    firewall = f'''#!/bin/bash
set -euo pipefail
# Reconcile only dedicated chains; restore commits their contents atomically.
iptables -w -N TB_VM_EGRESS 2>/dev/null || iptables -w -S TB_VM_EGRESS >/dev/null
ip6tables -w -N TB_VM_EGRESS 2>/dev/null || ip6tables -w -S TB_VM_EGRESS >/dev/null
iptables -w -N TB_VM_INGRESS 2>/dev/null || iptables -w -S TB_VM_INGRESS >/dev/null
iptables-restore -w --noflush <<'RULES'
*filter
-F TB_VM_EGRESS
-F TB_VM_INGRESS
-A TB_VM_EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
# libslirp may use the host's systemd-resolved stub: only DNS is permitted.
-A TB_VM_EGRESS -d 127.0.0.53 -p udp --dport 53 -j ACCEPT
-A TB_VM_EGRESS -d 127.0.0.53 -p tcp --dport 53 -j ACCEPT
{deny_rules}
-A TB_VM_EGRESS -j ACCEPT
-A TB_VM_INGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
-A TB_VM_INGRESS -i {interface} -s {ingress} -j ACCEPT
-A TB_VM_INGRESS -j REJECT
COMMIT
RULES
ip6tables-restore -w --noflush <<'RULES'
*filter
-F TB_VM_EGRESS
-A TB_VM_EGRESS -j REJECT
COMMIT
RULES
iptables -w -C OUTPUT -m owner --uid-owner {uid} -j TB_VM_EGRESS 2>/dev/null || iptables -w -I OUTPUT 1 -m owner --uid-owner {uid} -j TB_VM_EGRESS
ip6tables -w -C OUTPUT -m owner --uid-owner {uid} -j TB_VM_EGRESS 2>/dev/null || ip6tables -w -I OUTPUT 1 -m owner --uid-owner {uid} -j TB_VM_EGRESS
iptables -w -C INPUT -d {bind} -p tcp --dport {dashboard} -j TB_VM_INGRESS 2>/dev/null || iptables -w -I INPUT 1 -d {bind} -p tcp --dport {dashboard} -j TB_VM_INGRESS
'''
    guest_setup = '''#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
install -m 0755 -d /etc/apt/keyrings
curl -fsSL --retry 3 https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod 0644 /etc/apt/keyrings/docker.asc
cat > /etc/apt/sources.list.d/docker.sources <<'REPO'
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
REPO
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
install -m 0755 -d /etc/docker
# Docker's default backend is iptables. Disable native IPv6 and bound logs.
cat > /etc/docker/daemon.json <<'CONFIG'
{"iptables":true,"ip6tables":true,"ipv6":false,"log-driver":"local","log-opts":{"max-size":"10m","max-file":"3"}}
CONFIG
systemctl enable --now qemu-guest-agent fstrim.timer docker
systemctl restart docker
major=$(docker version --format '{{.Server.Version}}' | cut -d. -f1)
test "$major" -ge 26
iptables -S DOCKER-USER >/dev/null
fstrim -av
touch /var/lib/krypton-vm-ready
'''
    cloud_init = """#cloud-config
hostname: krypton
manage_etc_hosts: true
disable_root: true
ssh_pwauth: false
users:
  - name: krypton
    groups: [sudo]
    sudo: ["ALL=(ALL) NOPASSWD:ALL"]
    shell: /bin/bash
    lock_passwd: true
    ssh_authorized_keys:
      - """ + json.dumps(public_key) + """
package_update: true
packages: [qemu-guest-agent, curl, ca-certificates, iptables, python3]
write_files:
  - path: /etc/ssh/sshd_config.d/00-krypton.conf
    permissions: '0644'
    content: |
      PasswordAuthentication no
      KbdInteractiveAuthentication no
      PermitRootLogin no
  - path: /usr/local/sbin/krypton-guest-setup
    permissions: '0700'
    content: |
""" + "".join("      " + line + "\n" for line in guest_setup.splitlines()) + """runcmd:
  - [/usr/local/sbin/krypton-guest-setup]
"""
    service = f'''[Unit]
Description=Isolated Krypton KVM guest
Requires=krypton-kvm-firewall.service
After=network-online.target krypton-kvm-firewall.service
Wants=network-online.target
[Service]
Type=simple
User={USER}
Group={USER}
SupplementaryGroups=kvm
RuntimeDirectory=krypton-kvm
RuntimeDirectoryMode=0700
ExecStart={target}/run.sh
ExecStop=/usr/bin/python3 {target}/powerdown.py
TimeoutStopSec=120
KillSignal=SIGTERM
Restart=on-failure
RestartSec=10
CPUQuota=600%
CPUWeight=25
IOWeight=25
MemoryHigh=17G
MemoryMax=18G
MemorySwapMax=0
TasksMax=256
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths={target}/disk.qcow2 {target}/console.log
UMask=0077
[Install]
WantedBy=multi-user.target
'''
    firewall_service = f'''[Unit]
Description=Krypton dedicated UID and dashboard firewall
After=network-online.target
Before=krypton-kvm.service
[Service]
Type=oneshot
ExecStart={target}/firewall.sh
RemainAfterExit=yes
[Install]
WantedBy=multi-user.target
'''
    powerdown = '''#!/usr/bin/env python3
import json
import socket
import time
with socket.socket(socket.AF_UNIX) as sock:
    sock.settimeout(10)
    sock.connect('/run/krypton-kvm/qmp.sock')
    stream = sock.makefile('rwb')
    stream.readline()
    for command in ('qmp_capabilities', 'system_powerdown'):
        stream.write((json.dumps({'execute': command}) + '\\n').encode())
        stream.flush()
        while True:
            response = json.loads(stream.readline())
            if 'error' in response:
                raise RuntimeError(response['error'])
            if 'return' in response:
                break
    # Keep ExecStop alive while QEMU shuts down; systemd then kills only as fallback.
    sock.settimeout(105)
    while stream.readline():
        pass
'''
    return {"run.sh": "#!/bin/bash\nset -euo pipefail\nexec " + shlex.join(qemu_args) + "\n",
            "firewall.sh": firewall, "guest-setup.sh": guest_setup,
            "user-data": cloud_init, "meta-data": "instance-id: krypton-kvm-v1\nlocal-hostname: krypton\n",
            "krypton-kvm.service": service, "krypton-kvm-firewall.service": firewall_service,
            "powerdown.py": powerdown}


def verify_image(target):
    sums = target / "SHA256SUMS"
    base = target / IMAGE
    if not sums.exists():
        urllib.request.urlretrieve(IMAGE_URL + "SHA256SUMS", sums)
    expected = None
    for line in sums.read_text().splitlines():
        parts = line.split()
        if len(parts) == 2 and parts[1].lstrip("*") == IMAGE:
            expected = parts[0]
    if not expected or not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise ValueError("Official manifest lacks expected image digest")
    if not base.exists():
        partial = target / (IMAGE + ".partial")
        urllib.request.urlretrieve(IMAGE_URL + IMAGE, partial)
        partial.rename(base)
    digest = hashlib.sha256()
    with base.open("rb") as image:
        for block in iter(lambda: image.read(1024 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != expected:
        raise ValueError("Ubuntu base checksum mismatch; refusing disk creation/start")
    print("Ubuntu cloud image SHA256 verified:", expected, flush=True)


def apply(config):
    if os.geteuid() != 0:
        raise ValueError("Apply requires root on the authorized host")
    target = pathlib.Path(config["target"])
    fresh = not target.exists()
    if fresh:
        run("useradd", "--system", "--user-group", "--no-create-home", "--shell", "/usr/sbin/nologin", USER)
        target.mkdir(mode=0o750)
        (target / "deployment.json").write_text(json.dumps(config, sort_keys=True, indent=2) + "\n")
    account = pwd.getpwnam(USER)
    os.chown(target, 0, account.pw_gid)
    secrets = target / "secrets"
    secrets.mkdir(mode=0o700, exist_ok=True)
    os.chmod(secrets, 0o700)
    key = secrets / "operator_ed25519"
    if not key.exists():
        run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "krypton-operator", "-f", str(key))
    os.chmod(key, 0o600)
    verify_image(target)
    disk = target / "disk.qcow2"
    if not disk.exists():
        partial_disk = target / "disk.partial.qcow2"
        if partial_disk.exists():
            raise ValueError("Interrupted disk creation requires operator inspection")
        run("qemu-img", "convert", "-O", "qcow2", str(target / IMAGE), str(partial_disk))
        run("qemu-img", "resize", str(partial_disk), "160G")
        partial_disk.rename(disk)
    os.chown(disk, account.pw_uid, account.pw_gid)
    os.chmod(disk, 0o600)
    generated = render(config, account.pw_uid, key.with_suffix(".pub").read_text().strip())
    for name, content in generated.items():
        path = secrets / name if name in ("user-data", "meta-data") else target / name
        path.write_text(content)
        os.chmod(path, 0o700 if name.endswith((".sh", ".py")) else 0o600)
        if name in ("run.sh", "powerdown.py"):
            os.chown(path, account.pw_uid, account.pw_gid)
    seed = target / "seed.iso"
    if not seed.exists():
        run("cloud-localds", str(seed), str(secrets / "user-data"), str(secrets / "meta-data"))
    os.chown(seed, account.pw_uid, account.pw_gid)
    os.chmod(seed, 0o600)
    console = target / "console.log"
    console.touch(exist_ok=True)
    os.chown(console, account.pw_uid, account.pw_gid)
    for name in (NAME + ".service", NAME + "-firewall.service"):
        run("install", "-m", "0644", str(target / name), "/etc/systemd/system/" + name)
    run("systemd-analyze", "verify", "/etc/systemd/system/" + NAME + ".service",
        "/etc/systemd/system/" + NAME + "-firewall.service")
    run("systemctl", "daemon-reload")
    run("systemctl", "enable", NAME + "-firewall.service", NAME + ".service")
    # Firewall is refreshed before starting QEMU; repeats never restart the running guest.
    if subprocess.run(["systemctl", "is-active", "--quiet", NAME + "-firewall.service"]).returncode == 0:
        # Restarting a Requires unit stops QEMU. Execute its atomic reconciler in place.
        run("/bin/bash", str(target / "firewall.sh"))
    else:
        run("systemctl", "start", NAME + "-firewall.service")
    run("systemctl", "start", NAME + ".service")
    print("Guest service started. Verify cloud-init and isolation before deploying the application.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=pathlib.Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--apply", action="store_true")
    parser.add_argument("--check-host", action="store_true", help="Read-only host preflight during dry run")
    args = parser.parse_args()
    config = validate(json.loads(args.config.read_text()))
    if args.apply:
        with open("/run/lock/krypton-kvm-provision.lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            check_host(config)
            apply(config)
        return
    if args.check_host:
        check_host(config)
    else:
        check_target(pathlib.Path(config["target"]), config)
    if args.dry_run:
        print("Dry run: dedicated 6-vCPU / 16-GiB / 160 GiB KVM guest; no files, keys or rules changed.")
        print("Host preflight:", "passed" if args.check_host else "not requested")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, subprocess.CalledProcessError) as error:
        print(f"Refused: {error}", file=sys.stderr)
        sys.exit(1)
