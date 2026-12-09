#!/bin/sh
# Modified for the Krypton fork, October 2026: built-in Supermemory deployment default.
# Start Supermemory and publish the API key it generates on first boot to the volume that
# Krypton's api and worker mount read-only (SUPERMEMORY_API_KEY_FILE). The key cannot be preset.
set -eu
key_dir=/run/krypton-memory
(
  for _ in $(seq 1 180); do
    if [ -s "$SUPERMEMORY_DATA_DIR/api-key" ]; then
      cp "$SUPERMEMORY_DATA_DIR/api-key" "$key_dir/api-key.tmp"
      chmod 0444 "$key_dir/api-key.tmp"
      mv -f "$key_dir/api-key.tmp" "$key_dir/api-key"
      exit 0
    fi
    sleep 1
  done
  echo "krypton-supermemory: the API key file did not appear" >&2
) &
# The server prints its API key in its startup banner; keep it out of the container log.
log_pipe=/tmp/supermemory-log
rm -f "$log_pipe"
mkfifo -m 0600 "$log_pipe"
sed -u -E 's/sm_[A-Za-z0-9_]+/sm_<redacted>/g' <"$log_pipe" &
exec /usr/local/bin/supermemory-server >"$log_pipe" 2>&1
