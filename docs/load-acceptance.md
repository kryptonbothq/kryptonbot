<!-- Modified for the Krypton fork, October 2026: bounded multi-computer load acceptance. -->
# Computer load acceptance

`infra/vm/acceptance-load.py` runs the bounded one-, two- and four-computer load
acceptance on the dedicated guest. It boots fresh synthetic computers through the
native API, measures cold and warm desktop starts, runs a capped workload in every
computer for at least 30 minutes, and samples guest CPU, memory, swap and OOM. The
outer host is sampled by the operator. The global limit stays at 2 unless the
four-computer run passes.

## Prerequisites

- Run as root inside the guest, in synthetic acceptance mode
  (`acceptance-mode.py enter`). The script refuses to run against the owner database.
- Copy `acceptance-load.py` next to `acceptance-native.py` in `/home/krypton`. It
  signs in with the same native API client and stores its synthetic user in
  `/opt/krypton-candidate/acceptance-load-state.json` (mode 0600).
- No other computer may be running, because the cap is global. Stop the native
  fixture computers first (`acceptance-native.py stop`).
- The browser step loads `--url` (default `https://example.com`), which needs
  the same public egress as the adapter acceptance.

## Outer-host sampler

The guest cannot see the outer host. Start this sampler as root on the KVM host
before the first run and stop it with Ctrl-C after the last one. One file covers
all three runs, because each report is filtered to its own time window.

```sh
start=$(date +%s); while :; do awk -v ts="$(date +%s)" -v cpus="$(nproc)" -v oomj="$(journalctl -k -q --no-pager --since "@$start" | grep -ci oom)" '/^MemTotal:/{mt=$2} /^MemAvailable:/{ma=$2} /^SwapTotal:/{st=$2} /^SwapFree:/{sf=$2} /^oom_kill /{ok=$2} FILENAME=="/proc/loadavg"{l=$1} END{printf "{\"ts\":%d,\"cpus\":%d,\"load1\":%s,\"mem_total_kb\":%d,\"mem_available_kb\":%d,\"swap_total_kb\":%d,\"swap_free_kb\":%d,\"oom_kill\":%d,\"oom_journal\":%d}\n",ts,cpus,l,mt,ma,st,sf,ok,oomj}' /proc/loadavg /proc/meminfo /proc/vmstat; sleep 10; done >>krypton-host-metrics.jsonl
```

`acceptance-load.py --help` prints the same command.

## Run the 1, 2, 4 sequence

Each run takes the full duration plus boot time. Run it as a transient unit, so
that an SSH disconnect cannot interrupt it. Stopping the unit sends SIGTERM, which
still stops the run's computers and writes the report.

```sh
sudo systemd-run --unit=krypton-load-1 --collect python3 /home/krypton/acceptance-load.py --computers 1 --output /home/krypton/acceptance-load-1.json
sudo journalctl -fu krypton-load-1
sudo systemd-run --unit=krypton-load-2 --collect python3 /home/krypton/acceptance-load.py --computers 2 --output /home/krypton/acceptance-load-2.json
```

The four-computer run needs the cap raised in the synthetic fixture compose
only. The script refuses to run while the cap is too low and never changes
configuration itself.

```sh
sudo systemctl stop krypton-candidate.service
sudo python3 -c 'import json,pathlib; p=pathlib.Path("/opt/krypton-candidate/acceptance-compose.json"); m=json.loads(p.read_text()); m["services"]["supervisor"]["environment"]["SANDBOX_MAX_ACTIVE_COMPUTERS"]="4"; p.write_text(json.dumps(m))'
sudo systemctl reset-failed krypton-candidate.service
sudo systemctl start krypton-candidate.service
sudo systemd-run --unit=krypton-load-4 --collect python3 /home/krypton/acceptance-load.py --computers 4 --output /home/krypton/acceptance-load-4.json
```

Afterwards, set the fixture value back to `"2"` the same way. Leaving acceptance
mode (`acceptance-mode.py leave`) also returns to the committed compose file.

Copy the reports to the outer host with the operator key (see
`operator-deployment.md`). Then fold in the host samples there. The command
needs only Python, with no guest access.

```sh
python3 infra/vm/acceptance-load.py --from-report acceptance-load-4.json --host-metrics-file krypton-host-metrics.jsonl --output acceptance-load-4-final.json
```

Raise `SANDBOX_MAX_ACTIVE_COMPUTERS` above `"2"` in
`infra/compose/docker-compose.krypton.yml` only when the final four-computer report
says `PASS`. Make that change as a reviewed commit, with the report as evidence,
and deploy it through the normal candidate upgrade. If the run says `FAIL` or
`INCOMPLETE`, keep the limit at 2.

## What is measured

- **Cold start** starts with `computer/boot` on never-booted synthetic bots, so
  each gets a new container and home. It ends at the first desktop frame from
  the supervisor observation API. All N computers boot at once. The local image
  and the OS page cache stay warm.
- **Warm start** measures the same path again, right after a confirmed
  `computer/stop` of those computers.
- **Workload** runs a 20-second cycle in every computer:
  - Chromium navigates to `--url` and scrolls down and up.
  - A terminal task runs under `timeout 20 nice -n 10`. It writes 64 MiB from
    `/dev/urandom` and gzips it.
  - One input-to-frame probe follows.

  The run sends a `computer/heartbeat` every 60 seconds, as an open dashboard
  does, so idle retirement cannot stop the computers mid-run.
- **Input-to-frame** works like this. The probe focuses xterm and captures a
  baseline frame. It sends one key through the same desktop action and
  observation API as `acceptance-adapter.mjs`. It then polls observations until
  the frame hash changes, for at most 3 seconds. The time includes capture and
  transfer, so it is a conservative upper bound. It does not cover the noVNC
  viewer or browser network path.
- **Guest samples** are taken every `--interval` seconds (default 10). They
  record:
  - `/proc/loadavg` and `/proc/stat` CPU;
  - MemAvailable and swap;
  - the `/proc/vmstat` `oom_kill` count;
  - `docker stats` for the run's own containers.

  At the end, the run also checks kernel journal OOM lines and container
  `OOMKilled`.

| Criterion | Pass when |
| --- | --- |
| duration | at least 30 minutes of parallel load |
| cold_start / warm_start | every computer at most 30 s / 10 s |
| input_to_frame_p95 | nearest-rank p95 at most 500 ms; probes with no frame change count as about 3000 ms |
| workload | at most 1% failed steps; every computer probed and still running; no aborts |
| guest_oom / host_oom | no OOM kill, OOM journal line or OOM-killed container |
| guest_swap / host_swap | no persistent swap growth: the median swap use of the last quarter of samples is at most 64 MiB above the median of the first quarter |
| host_starvation | host MemAvailable never below 10% and p95 of load1 per CPU at most 1.0 |

The verdict is `PASS` only when every criterion passes. It is `FAIL` when any
criterion fails. It is `INCOMPLETE` when a criterion was not measured, for
example when no host file was given. The exit status is 0 only for `PASS`.
Runs shorter than 30 minutes (`--minutes 2`) are smoke tests, and they report
`FAIL` for duration.

Limitations:

- A desktop change unrelated to the key can end a probe early. The toolbar clock
  ticking over a minute is one example. This happens at most about once a minute
  per computer.
- Each run creates new synthetic bots and stops their computers. The stopped
  containers remain in the fixture until acceptance cleanup.
