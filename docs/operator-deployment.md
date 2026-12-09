# Isolated Linux guest

The application, database, supervisor and bot computers run inside one Ubuntu
24.04 guest. The outer host only runs QEMU and the existing HTTPS ingress.
Provisioning does not deploy the application or change ingress routes.

Use a Linux KVM host with Python 3, QEMU, cloud-image-utils, iptables/ip6tables,
OpenSSH and systemd already installed. Reserve at least 20 GiB available memory
and 180 GiB free storage before creating the sparse 160-GiB disk. The guest has
6 host CPU vCPUs and 16 GiB RAM. Its service caps CPU at 600%, memory at 18 GiB
(17 GiB soft pressure limit), and host swap at zero, with CPU/IO weights of 25.

Copy `infra/vm/config.example.json` into an ignored operator directory; replace
every example value. `target` must be an absent dedicated directory ending in
`krypton-kvm`. Include all outer-host public IPv4 addresses and public LAN
ranges in `denied_public_cidrs`. The private dashboard bind must belong to the
host. Set the ingress source IP and bridge interface to the existing ingress
container. Keep the operator config and all generated state outside Git.

```sh
python3 -m unittest discover -s infra/vm -p 'test_*.py'
sudo python3 infra/vm/provision.py --config /operator/config.json --dry-run --check-host
sudo python3 infra/vm/provision.py --config /operator/config.json --apply
```

The provisioner refuses unrelated existing targets, users, units and occupied
ports. A matching deployment marker allows retries without overwriting the
disk, operator key or cloud-init seed and without restarting a running guest.
The official Ubuntu HTTPS checksum manifest is retained and the base image is
SHA256-verified on every apply, including reused downloads. Image updates
require a separately reviewed replacement guest; retries preserve the pin.
Review generated units and `bash -n` the scripts before the first apply.

QEMU runs as `qemukrypton`, with q35/KVM/host CPU, virtio NIC/storage,
`cache=none`, asynchronous threaded IO, discard and QEMU guest-agent/QMP
sockets. There are no host mounts, Docker socket shares, desktop forwards or
public SSH forwards. The private operator key lives only in the target's
root-only `secrets` directory. Password login and root SSH are disabled.

Connect from the outer host with the generated key:

```sh
ssh -i /mnt/example/krypton-kvm/secrets/operator_ed25519 -p 19022 krypton@127.0.0.1
```

For remote management, tunnel the loopback SSH port through your existing host
SSH connection. Verify and retain the guest host key in an ignored operator
known-hosts file on first connection. Never print, transfer into Git, or reuse
the private operator key for a different guest.

After retaining the guest host key, run the host-side acceptance verifier with
the private config. `--reboot` explicitly requests a guest reboot; omit it while
workloads are active. `--ingress-container` takes the existing ingress container
name and runs a short fixed-body HTTP canary on an otherwise free guest port
8080. It checks that ingress succeeds while host-local access is rejected, then
stops its temporary unit. It never serves guest files or changes ingress config.

```sh
sudo python3 infra/vm/verify.py --config /operator/config.json --reboot --ingress-container example-ingress
sudo python3 infra/vm/check-repeat.py --config /operator/config.json
```

Verification output contains non-secret deployment addresses and belongs in an
ignored operator report. The network check briefly opens an outer-host canary
on a random TCP port to prove a real listening host service is unreachable from
the guest, then closes it. Retry verification requires that both the QEMU PID
and guest boot identity remain unchanged.

The virtio user-mode NIC proxies guest traffic through the dedicated QEMU UID.
Owner-scoped rules reject host addresses, private/LAN/metadata ranges and all
IPv6 output. IPv6 is also disabled on the user-mode network. Only host DNS
stub TCP/UDP 53 and established replies are exempted. The dashboard forward
binds to the private bridge address, accepts only the configured ingress
source/interface and established replies, and forwards to guest port 8080.
The firewall service must run before QEMU; rules persist across host boot and
reconcile only dedicated chains. A changed ingress container IP requires an
operator config change and reviewed firewall reconciliation. Do not flush
host/Docker chains. User-mode networking favors isolation and simple lifecycle;
benchmark it with the application before claiming desktop latency targets.

Cloud-init installs Docker Engine from Docker's signed official Ubuntu
repository, requires Engine >=26, verifies the `DOCKER-USER` iptables chain,
enables QEMU guest-agent and periodic trim, and bounds Docker logs. Bot-level
egress and admission limits are application deployment responsibilities.
They must be verified separately before exposing the application.

Before application deployment verify: cloud-init completed and
`/var/lib/krypton-vm-ready` exists; Docker Engine >=26 and `DOCKER-USER` exists;
guest-agent responds; `fstrim -av` succeeds; SSH rejects passwords/root;
guest public HTTPS and DNS work while outer-host/private/metadata/IPv6 probes
fail; the private dashboard accepts only ingress; systemd ceilings match; a
guest reboot retains its disk, firewall, Docker and management access.

Stop gracefully with `systemctl stop krypton-kvm`; the dedicated QMP helper
requests ACPI shutdown and waits, with systemd's bounded kill fallback.
Stopping retains storage and firewall rules. Back up the guest disk only after
stopping QEMU or using a reviewed consistent snapshot workflow. This provisioner
never deletes VM assets and does not modify preserved guests or host services.

References: [Ubuntu cloud images](https://cloud-images.ubuntu.com/noble/current/),
[Docker Ubuntu installation](https://docs.docker.com/engine/install/ubuntu/),
[Docker packet filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/).
