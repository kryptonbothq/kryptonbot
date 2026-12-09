# Computer capacity (Krypton fork)

Three controls keep a host's workspace computers inside its memory and disk, and keep bot browsers
lean. Each one builds on what upstream already does, and each one is off when its setting is
`0`.

## How computers work today (upstream)

- **One computer per workspace.** The Docker container `krypton-bot-team-<id>` is shared by all bots
  in the workspace. Its home (`/home/krypton`) is a subpath of the data volume, so it survives stop,
  start and replacement. Docker's checkpoint only advances a revision marker.
- **Boot and wake.** The first tool call that needs the computer runs `provisionComputer`. That
  either creates the container or starts the stopped one. It runs inside the tool call, so the bot
  just waits. A stopped computer on the same image starts again with its home intact.
- **Idle sleep.** Every boot and every use schedules a `computer.sleep` job for last use plus
  `SANDBOX_IDLE_MS` (upstream default 10 min). When the job runs, `sleepComputerIfIdle` stops the
  computer only if nothing holds it:
  - no queued or running run (a waiting takeover gets a 30-minute grace);
  - no live execution lease;
  - no background shell job;
  - no user control lease.

  A viewer's heartbeat reschedules the job, so an open screen keeps the computer awake.
- **Admission.** The supervisor serializes starts behind one lock. It caps active computers
  (`SANDBOX_MAX_ACTIVE_COMPUTERS`) and computers per workspace (`SANDBOX_MAX_COMPUTERS_PER_SPACE`).
  Refusals come back as `ComputerCapacityError` 429/503.
- **Browsers.**
  - Each bot screen runs its own Chromium profile.
  - `browser_navigate` and `browser_act` work in the visible tab.
  - `open_path` and `launch_app` open URLs in a new tab through DevTools `/json/new`, and so do
    links that open new windows.
  - Nothing ever closes a tab, and `--restore-last-session` brings every tab back on the next
    start, so tabs pile up across tasks. That is how a screen reached 7 tabs and an "Aw, Snap"
    out-of-memory crash.

## Idle sleep

`KRYPTON_COMPUTER_IDLE_MINUTES` feeds upstream's idle timer and on/off switch. The Krypton compose
files set it to 15; `0` turns idle sleep off. When it is unset, upstream's `SANDBOX_IDLE_MS` applies
unchanged. On Krypton Cloud a plan can lengthen it (Max 30 min). A computer is never stopped while
any of upstream's holds applies, and the next use wakes it through the normal boot path.

## Admission by memory

Before a computer starts, the supervisor adds up the memory limits of the running computers plus the
new one. If the total is over `KRYPTON_COMPUTER_MEMORY_BUDGET` (default: the Docker host's memory
minus `KRYPTON_HOST_RESERVE`, 6g), it refuses with 503 "Computer is starting soon: the server is
busy."

A provision request may carry `krypton.memory` (a Docker size such as `6g`) with the computer's own
limit; the cloud build sends each plan's RAM there. The supervisor uses it for this admission check,
for a new container, and on wake when the limit changed while the computer slept. Without it,
`KRYPTON_COMPUTER_MEMORY` applies as before; a malformed value is ignored.

Provisioning then sleeps the longest-idle computer of another workspace and retries:
- the candidate has had no use, run or viewer for 3 minutes;
- it is slept through `sleepComputerIfIdle`, so a busy one is never touched;
- on Krypton Cloud, lower plan priority goes first.

If nothing can be slept, it waits and retries for up to `KRYPTON_COMPUTER_ADMISSION_WAIT_MS`
(default 2 min, 0 = no wait). Upstream's active-computer 429 gets the same treatment. Upstream's transient
"being reconciled" 503, which asks the client to retry after 5 s, is retried up to three times. When the host
total or inventory cannot be read, admission lets the start through, as upstream does.

## Disk

`KRYPTON_COMPUTER_DISK` (for example `20g`) becomes Docker's `StorageOpt size` on new computers. It
is applied only when the daemon really enforces it. On first use the supervisor starts a throwaway
container with a 64m limit that tries to write 96 MiB, and only a refused write counts as support.
In practice that means overlay2 on xfs mounted with `pquota`, btrfs or zfs. Docker Desktop's
containerd snapshotter accepts the option but ignores it, so it reports as unsupported.

`StorageOpt` limits the computer's own layer, not the home volume. `GET /computers/:id/disk`
returns:
- the writable layer size (Docker `SizeRw`);
- the home size (`du`, while the computer is running);
- the limit, whether it is enforced, and the storage driver.

On Krypton Cloud, computer homes count toward the plan's single storage total.

To check a host, run `docker info --format '{{.Driver}} {{json .DriverStatus}}'` and
`findmnt -no FSTYPE,OPTIONS /var/lib/docker`. The result must be overlay2 on xfs with `prjquota` or
`pquota`. Then read `enforced` from `/computers/:id/disk`.

## Browser tabs

`krypton-tabs` (in the computer image) works only through Chromium's DevTools HTTP endpoints. The
supervisor calls it at three points in upstream's screen lease lifecycle:

- **Task start** (first use of a new screen lease): it records the tabs that already exist. Those,
  and tabs opened while the user has Take control, belong to the user and are never closed.
- **After `browser_navigate` and `browser_act`** (in the background; the bot does not wait): it
  enforces `KRYPTON_BROWSER_MAX_TABS` (default 5, 0 = off). Over the cap, it closes the least
  recently used tabs that the bot opened. It never closes the active tab.
- **Task end** (warm screen release): it closes the tabs that task opened, except the active one.
  It does nothing while the user has Take control. `KRYPTON_BROWSER_CLOSE_TASK_TABS=0` turns this
  off.

`KRYPTON_BROWSER_TAB_HYGIENE=0` turns all of it off. If the state is unknown or anything fails,
nothing is closed.

The image also:
- turns on Chromium's Memory Saver policy (`HighEfficiencyModeEnabled`,
  `MemorySaverModeSavings: 1`);
- passes `--renderer-process-limit` from `KRYPTON_BROWSER_RENDERER_LIMIT` (image default 8, 0 =
  Chromium's own limit).

No background-throttling switches are set, so Chromium's default throttling of hidden tabs stays on.
The bot prompt asks bots to reuse the current tab and close tabs they no longer need.

## Settings

| Setting | Where | Default | Off |
| --- | --- | --- | --- |
| `KRYPTON_COMPUTER_IDLE_MINUTES` | api, worker | 15 (Krypton compose) | `0` |
| `KRYPTON_COMPUTER_MEMORY_BUDGET` | supervisor | host memory − reserve | `0` |
| `KRYPTON_HOST_RESERVE` | supervisor | `6g` | |
| `KRYPTON_COMPUTER_ADMISSION_WAIT_MS` | api, worker | `120000` | `0` (no wait) |
| `KRYPTON_COMPUTER_DISK` | supervisor | unset | unset or `0` |
| `KRYPTON_BROWSER_MAX_TABS` | supervisor | `5` | `0` |
| `KRYPTON_BROWSER_CLOSE_TASK_TABS` | supervisor | `1` | `0` |
| `KRYPTON_BROWSER_TAB_HYGIENE` | supervisor | on | `0` |
| `KRYPTON_BROWSER_RENDERER_LIMIT` | computer image | `8` | `0` |

With a memory budget in place, set `SANDBOX_MAX_ACTIVE_COMPUTERS=0` so memory, not a fixed count,
decides.

## End-to-end check

`packages/testkit/src/cli/krypton-capacity-e2e.ts` starts its own compose project `kcap-e2e`
(Postgres, the real supervisor, the real computer image). It drives the computers through the real
adapters, prints a JSON report, and removes everything it created:

```sh
docker build -t krypton/computer:kcap-e2e infra/sandboxes/computer
docker build -f infra/sandboxes/supervisor/Dockerfile -t krypton/supervisor:kcap-e2e .
KCAP_SUPERVISOR_IMAGE=krypton/supervisor:kcap-e2e KCAP_COMPUTER_IMAGE=krypton/computer:kcap-e2e \
  KRYPTON_COMPUTER_IDLE_MINUTES=1 pnpm exec tsx packages/testkit/src/cli/krypton-capacity-e2e.ts
```

Use `--mode=baseline` with images built from the upstream commit for the comparison numbers.
