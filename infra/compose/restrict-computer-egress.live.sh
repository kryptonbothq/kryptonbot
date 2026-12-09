#!/usr/bin/env bash
# Modified for the Krypton fork, October 2026: guest-only network enforcement fixtures.
# Explicit operator-only test. Never run on a shared or outer-host Docker daemon.
set -Eeuo pipefail
: "${KRYPTON_FIXTURE_DOCKER_NAME:?Set to the dedicated guest Docker daemon name}"
: "${KRYPTON_FIXTURE_IMAGE:?Set to a cached pinned Node/Python diagnostic image ID}"
[[ "$KRYPTON_FIXTURE_IMAGE" == sha256:* ]] || { echo "A pinned cached image ID is required" >&2; exit 2; }
[[ -z "${DOCKER_HOST:-}" && -z "${DOCKER_CONTEXT:-}" ]] || exit 2
[[ "$(docker info --format '{{.Name}}')" == "$KRYPTON_FIXTURE_DOCKER_NAME" ]] || exit 2
docker image inspect "$KRYPTON_FIXTURE_IMAGE" >/dev/null
# Refuse an active deployment: this fixture owns only otherwise unused rules.
if iptables -S DOCKER-USER | grep -q krypt-c || ip6tables -S FORWARD | grep -q krypt-c ||
   [[ -e /etc/systemd/system/krypton-computer-egress.service || -e /usr/local/sbin/krypton-computer-egress ]]; then
  echo "Existing Krypton isolation rules: use a dedicated validation guest" >&2; exit 2
fi
script="${KRYPTON_FIXTURE_RULES:-$(dirname "$0")/restrict-computer-egress.sh}"
prefix="krypton-egress-fixture-$$"
network="$prefix-bot"
other="$prefix-other"
appnet="$prefix-app"
names=()
networks=()
rules=0
cleanup() {
  local name
  for name in "${names[@]}"; do docker rm -f "$name" >/dev/null 2>&1 || true; done
  for name in "${networks[@]}"; do docker network rm "$name" >/dev/null 2>&1 || true; done
  if ((rules)); then bash "$script" --remove >/dev/null; fi
}
trap cleanup EXIT
docker network create --ipv6 --subnet fd42:7462:101::/64 -o com.docker.network.bridge.name=krypton-cfa0010 "$network" >/dev/null
networks+=("$network")
docker network create --ipv6 --subnet fd42:7462:102::/64 -o com.docker.network.bridge.name=krypton-cfa0020 "$other" >/dev/null
networks+=("$other")
docker network create "$appnet" >/dev/null
networks+=("$appnet")
server='const h=require("node:http"),f=(q,s)=>s.end("fixture-ok"); h.createServer(f).listen(17070,"0.0.0.0"); h.createServer(f).listen({port:17070,host:"::",ipv6Only:true}).on("error",e=>{if(e.code!=="EAFNOSUPPORT")throw e})'
run_server() {
  local name="$1" net="$2"; shift 2
  names+=("$name")
  docker run -d --name "$name" --network "$net" --restart no --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges:true \
    --cpus .25 --memory 128m --memory-swap 128m --pids-limit 64 "$@" "$KRYPTON_FIXTURE_IMAGE" node -e "$server" >/dev/null
}
bot="$prefix-bot"; peer="$prefix-supervisor"; sibling="$prefix-sibling"; app="$prefix-app"; host="$prefix-host"
# Start with IPv6 enabled to independently test the firewall's IPv6 fallback.
run_server "$bot" "$network" --mac-address 02:54:42:00:00:01
run_server "$peer" "$network"
run_server "$sibling" "$other" --mac-address 02:54:42:00:00:01
run_server "$app" "$appnet"
# Only a synthetic guest listener, no published ports or ingress changes.
run_server "$host" host
v4() { docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$1"; }
v6() { docker inspect --format '{{range .NetworkSettings.Networks}}{{.GlobalIPv6Address}}{{end}}' "$1"; }
gateway="$(docker network inspect --format '{{range .IPAM.Config}}{{if .Gateway}}{{.Gateway}} {{end}}{{end}}' "$network" | awk '{print $1}')"
probe='const net=require("node:net"); const s=net.connect({host:process.argv[1],port:17070}); s.setTimeout(1200); s.on("connect",()=>{s.destroy();process.exit(0)}); s.on("error",()=>process.exit(1)); s.on("timeout",()=>{s.destroy();process.exit(1)});'
connect() { docker exec "$1" node -e "$probe" "$2"; }
for name in "${names[@]}"; do
  ready=0
  for attempt in {1..30}; do if connect "$name" 127.0.0.1; then ready=1; break; fi; sleep .1; done
  ((ready)) || { echo "Fixture failed to listen: $name"; exit 2; }
done
# Positive baseline ensures these are real live targets before enforcement.
connect "$bot" "$(v4 "$peer")"
connect "$bot" "$gateway"
connect "$bot" "$(v6 "$peer")"
rules=1
bash "$script" --apply
failures=0
denied() {
  local label="$1" from="$2" destination="$3"
  if connect "$from" "$destination"; then echo "FAIL allowed $label"; failures=$((failures + 1)); else echo "PASS blocked $label"; fi
}
allowed() {
  local label="$1" from="$2" destination="$3"
  if connect "$from" "$destination"; then echo "PASS allowed $label"; else echo "FAIL blocked $label"; failures=$((failures + 1)); fi
}
denied same-bridge-supervisor-v4 "$bot" "$(v4 "$peer")"
denied other-computer-v4 "$bot" "$(v4 "$sibling")"
denied app-service-v4 "$bot" "$(v4 "$app")"
denied guest-host-v4 "$bot" "$gateway"
denied same-bridge-supervisor-v6 "$bot" "$(v6 "$peer")"
denied other-computer-v6 "$bot" "$(v6 "$sibling")"
denied guest-host-v6 "$bot" fd42:7462:101::1
allowed trusted-control-v4 "$peer" "$(v4 "$bot")"
# Read a response body, covering actual control/screen reply traffic, not only SYN.
docker exec "$peer" node -e 'require("node:http").get({host:process.argv[1],port:17070},r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>process.exit(b==="fixture-ok"?0:1))}).on("error",()=>process.exit(1))' "$(v4 "$bot")"
echo "PASS trusted-control-response"
docker exec "$bot" node -e 'require("node:dns").promises.resolve4("example.com").then(a=>process.exit(a.length?0:1)).catch(()=>process.exit(1))'
echo "PASS public-DNS"
docker exec "$bot" node -e 'const r=require("node:https").get("https://example.com",s=>{s.resume();s.on("end",()=>process.exit(s.statusCode===200?0:1))});r.setTimeout(15000,()=>r.destroy());r.on("error",()=>process.exit(1))'
echo "PASS public-HTTPS"
docker exec "$bot" python3 -c 'import socket
try: socket.socket(socket.AF_PACKET,socket.SOCK_RAW)
except PermissionError: print("PASS raw-Ethernet-spoof-refused")
else: raise SystemExit("FAIL raw Ethernet allowed")'
docker exec "$bot" python3 -c 'import fcntl,socket,struct
s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
try: fcntl.ioctl(s,0x8924,struct.pack("16sH14s",b"eth0",1,b"\x02\x00\x00\x00\x00\x02"))
except PermissionError: print("PASS MAC-change-refused")
else: raise SystemExit("FAIL MAC change allowed")'
# Recreate the computer using the complete production IPv6-disable policy.
docker rm -f "$bot" >/dev/null
run_server "$bot" "$network" --mac-address 02:54:42:00:00:01 \
  --sysctl net.ipv6.conf.all.disable_ipv6=1 --sysctl net.ipv6.conf.default.disable_ipv6=1
docker exec "$bot" node -e 'const fs=require("node:fs");for(const k of ["all","default","eth0"]){if(fs.readFileSync(`/proc/sys/net/ipv6/conf/${k}/disable_ipv6`,"utf8").trim()!=="1")process.exit(1)}'
echo "PASS production-IPv6-disabled"
denied production-private-v4 "$bot" "$(v4 "$peer")"
denied production-private-v6 "$bot" "$(v6 "$peer")"
# Restart retains the fixed endpoint identity and the active firewall policy.
docker restart "$bot" >/dev/null
denied restarted-private-v4 "$bot" "$(v4 "$peer")"
denied restarted-private-v6 "$bot" "$(v6 "$peer")"
if [[ "${KRYPTON_FIXTURE_RESTART_DOCKER:-0}" == 1 ]]; then
  # Separate explicit opt-in: refuse a restart if ANY other workload is active.
  while IFS= read -r running; do
    [[ -z "$running" ]] && continue
    printf '%s\n' "${names[@]}" | grep -qxF "$running" || { echo "Unowned active container: refusing daemon restart" >&2; exit 2; }
  done < <(docker ps --format '{{.Names}}')
  bash "$script" --install
  before="$(systemctl show krypton-computer-egress.service -p InvocationID --value)"
  mapfile -t servers < <(printf '%s\n' "${names[@]}" | sort -u)
  docker stop "${servers[@]}" >/dev/null
  marker="$prefix-reservation"
  docker create --name "$marker" --network none --restart no --user 1000:1000 --cap-drop ALL \
    --security-opt no-new-privileges:true --read-only --memory 6m --memory-swap 6m --cpus .1 --pids-limit 1 \
    "$KRYPTON_FIXTURE_IMAGE" /bin/false >/dev/null
  names+=("$marker")
  # Remove only two owned rules while every computer fixture is stopped. A new
  # policy invocation must repair them before any fixture is explicitly started.
  iptables -D DOCKER-USER -i krypt-c+ -o krypt-c+ -j DROP
  ip6tables -D FORWARD -i krypt-c+ -j DROP
  systemctl restart docker.service
  reconciled=0
  for attempt in {1..30}; do
    after="$(systemctl show krypton-computer-egress.service -p InvocationID --value)"
    if [[ -n "$after" && "$after" != "$before" ]] && systemctl is-active --quiet krypton-computer-egress.service &&
      iptables -C DOCKER-USER -i krypt-c+ -o krypt-c+ -j DROP && ip6tables -C FORWARD -i krypt-c+ -j DROP; then
      reconciled=1; break
    fi
    sleep 1
  done
  ((reconciled)) || { echo "Policy did not reconcile on the new Docker lifecycle" >&2; exit 1; }
  [[ -z "$(docker ps -q)" ]] || { echo "A fixture auto-started before the launcher gate" >&2; exit 1; }
  [[ "$(docker inspect --format '{{.State.Status}}' "$marker")" == created ]] || exit 1
  echo "PASS Docker-restart-policy-reconciled invocation=$before->$after"
  echo "PASS no-computer-or-reservation-auto-start"
  docker start "${servers[@]}" >/dev/null
  for name in "${servers[@]}"; do
    ready=0
    for attempt in {1..30}; do if connect "$name" 127.0.0.1; then ready=1; break; fi; sleep .1; done
    ((ready)) || exit 1
  done
  denied daemon-restarted-private-v4 "$bot" "$(v4 "$peer")"
  denied daemon-restarted-private-v6 "$bot" "$(v6 "$peer")"
  allowed daemon-restarted-trusted-control "$peer" "$(v4 "$bot")"
fi
bash "$script" --apply
denied reconciled-private-v4 "$bot" "$(v4 "$peer")"
denied reconciled-private-v6 "$bot" "$(v6 "$peer")"
allowed reconciled-trusted-control "$peer" "$(v4 "$bot")"
docker inspect --format '{{json .HostConfig}}' "$bot"
iptables -nvL DOCKER-USER
ip6tables -nvL FORWARD
echo "Fixture failures: $failures"
((failures == 0))
