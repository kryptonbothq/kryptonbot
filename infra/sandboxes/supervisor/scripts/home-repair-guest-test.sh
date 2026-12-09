#!/usr/bin/env bash
# Krypton fork, October 2026: guest integration test for the computer home repair container.
#
# Not run by CI. Needs Linux, Docker and root (it creates files owned by uid 1000 and by root):
#   sudo bash infra/sandboxes/supervisor/scripts/home-repair-guest-test.sh [computer-image]
# It builds a throwaway home under a fresh mktemp directory, runs the same repair command and
# lockdown flags as src/home-repair.ts (a unit test keeps them in sync), and checks that uid-owned
# entries are fixed while a root-owned file and a symlink's outside target stay untouched.
# Never point it at real homes or Docker volumes.
set -euo pipefail

IMAGE="${1:-${KRYPTON_COMPUTER_IMAGE:-krypton-computer:latest}}"
[ "$(id -u)" = 0 ] || { echo "run as root (sudo): it creates uid 1000 and root-owned fixtures" >&2; exit 2; }
docker image inspect "$IMAGE" >/dev/null

REPAIR_SCRIPT=$(cat <<'EOF'
set -o pipefail
find "$1" -xdev ! -type l -uid "$2" \( \( -type d ! -perm -u=rwx -exec chmod u+rwx {} \; -printf '%P\n' \) -o \( ! -type d ! -perm -u=r -printf '%P\n' -exec chmod u+rw {} + \) \) 2>/dev/null | awk -v n=5 'NR<=n{print ($0==""?".":substr($0,1,120))} END{print "fixed " NR}'
EOF
)

WORK="$(mktemp -d /tmp/krypton-home-repair-XXXXXX)"
case "$WORK" in
  /tmp/krypton-home-repair-??????) ;;
  *) echo "unexpected work dir: $WORK" >&2; exit 2 ;;
esac
cleanup() {
  chmod -R u+rwX "$WORK" 2>/dev/null || true
  rm -r -- "$WORK"
}
trap cleanup EXIT

H="$WORK/home"
mkdir -p "$H/go/pkg/mod/example.com/m@v1.0.0" "$H/locked" "$H/rootdir" "$WORK/outside"
echo module > "$H/go/pkg/mod/example.com/m@v1.0.0/go.mod"
echo secret > "$H/locked/inner"
echo data > "$H/unreadable"
echo outside > "$WORK/outside/target"
ln -s "$WORK/outside/target" "$H/link-out"
ln -s /etc/hostname "$H/link-etc"
mkdir "$WORK/outside/dir"
ln -s "$WORK/outside/dir" "$H/link-dir"
echo foreign > "$H/foreign"
# A find planted where the computer's own PATH looks first must never run in the repair.
mkdir -p "$H/.local/bin"
printf '#!/bin/sh\necho planted > /home/krypton/planted\n' > "$H/.local/bin/find"
chmod 0755 "$H/.local/bin/find"
chown -R 1000:1000 "$H" "$WORK/outside"
chown -h 1000:1000 "$H/link-out" "$H/link-etc" "$H/link-dir"
chown 1001:1001 "$H/foreign"
chmod 0000 "$H/foreign"
echo root > "$H/root-owned"
chown 0:0 "$H/root-owned" "$H/rootdir"
chmod 0400 "$H/root-owned"
chmod 0555 "$H/rootdir"
chmod 0000 "$WORK/outside/target"
chmod 0555 "$WORK/outside/dir"
chmod 0000 "$H/locked/inner" "$H/unreadable"
chmod 0000 "$H/locked"
chmod 0555 "$H/go/pkg/mod/example.com/m@v1.0.0" "$H/go/pkg/mod/example.com" "$H/go/pkg/mod"
chmod 0555 "$H"
ETC_BEFORE=$(stat -c '%a %u' /etc/hostname)

set +e
OUT=$(timeout 120 docker run --rm --name "krypton-home-repair-guest-test-$$" \
  --user 1000:1000 --network none --cap-drop ALL --security-opt no-new-privileges \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
  --pids-limit 64 --memory 256m --cpus 1 \
  --label krypton.homeRepair=true -e LD_PRELOAD= -e PATH=/usr/sbin:/usr/bin:/sbin:/bin -w / \
  -v "$H:/home/krypton" --entrypoint bash "$IMAGE" \
  -c "$REPAIR_SCRIPT" home-repair /home/krypton 1000)
CODE=$?
set -e
echo "$OUT"
echo "exit $CODE"

fail=0
expect() { # path mode uid
  local got
  got=$(stat -c '%a %u' "$1")
  if [ "$got" = "$2 $3" ]; then echo "ok   $1 $got"; else echo "FAIL $1 got '$got' want '$2 $3'"; fail=1; fi
}
expect "$H" 755 1000
expect "$H/go/pkg/mod" 755 1000
expect "$H/go/pkg/mod/example.com/m@v1.0.0" 755 1000
expect "$H/locked" 700 1000
expect "$H/locked/inner" 600 1000
expect "$H/unreadable" 600 1000
expect "$H/root-owned" 400 0
expect "$H/rootdir" 555 0
expect "$H/foreign" 0 1001
expect "$WORK/outside/target" 0 1000
expect "$WORK/outside/dir" 555 1000
[ ! -e "$H/planted" ] || { echo "FAIL planted find ran"; fail=1; }
[ "$(stat -c '%a %u' /etc/hostname)" = "$ETC_BEFORE" ] || { echo "FAIL host /etc/hostname changed"; fail=1; }
[ "$CODE" = 0 ] || { echo "FAIL repair exit $CODE"; fail=1; }
grep -qx 'fixed 7' <<<"$OUT" || { echo "FAIL expected 'fixed 7'"; fail=1; }
[ "$fail" = 0 ] && echo "home repair guest test: PASS" || { echo "home repair guest test: FAIL"; exit 1; }
