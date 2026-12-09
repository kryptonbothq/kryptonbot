// Krypton fork, October 2026: bot browser tab hygiene, driven from upstream's screen lease
// lifecycle (acquire, page-browser call, warm release, take control). The work happens in the
// computer image's krypton-tabs; failures are ignored so a bot never sees them.
import { getLogger } from "@krypton/logging";

export type ContainerRunner = (
  argv: string[],
  options: { env: string[]; timeoutMs: number },
) => Promise<{ stdout: string; stderr: string; code: number }>;

const TAB_COMMAND_TIMEOUT_MS = 5_000;
const begun = new Map<string, string>();

/** KRYPTON_BROWSER_TAB_HYGIENE=0 turns every tab action off. */
export function tabHygieneEnabled(env = process.env): boolean {
  return env.KRYPTON_BROWSER_TAB_HYGIENE?.trim() !== "0";
}

export function tabCommandEnv(debugPort: number, env = process.env): string[] {
  return [
    `KRYPTON_CDP_PORT=${debugPort}`,
    "HOME=/home/krypton",
    "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    ...["KRYPTON_BROWSER_MAX_TABS", "KRYPTON_BROWSER_CLOSE_TASK_TABS"]
      .filter((name) => env[name]?.trim())
      .map((name) => `${name}=${env[name]!.trim()}`),
  ];
}

async function runTabs(run: ContainerRunner, debugPort: number, args: string[]) {
  if (!tabHygieneEnabled()) return;
  try {
    const result = await run(["/usr/local/bin/krypton-tabs", ...args], {
      env: tabCommandEnv(debugPort),
      timeoutMs: TAB_COMMAND_TIMEOUT_MS,
    });
    // An image without krypton-tabs exits 126/127: nothing to do until it is replaced.
    if (result.code === 0 && result.stdout.includes('"closed": ["')) {
      getLogger().info("computer.tabs_closed", { command: args[0], result: result.stdout.trim() });
    }
  } catch {
    // Tab hygiene is best effort and never fails the caller.
  }
}

/** Once per screen lease: remember which tabs the task did not open. */
export async function beginTabTask(
  run: ContainerRunner,
  screen: string,
  leaseId: string | undefined,
  debugPort: number,
) {
  if (!leaseId || begun.get(screen) === leaseId) return;
  begun.set(screen, leaseId);
  await runTabs(run, debugPort, ["begin", leaseId]);
}

/** Task ended: close the tabs it opened (except the active one), then apply the cap. */
export async function endTabTask(
  run: ContainerRunner,
  screen: string,
  leaseId: string | undefined,
  debugPort: number,
  userInControl: boolean,
) {
  if (!leaseId || begun.get(screen) !== leaseId) return;
  begun.delete(screen);
  if (userInControl) return;
  await runTabs(run, debugPort, ["end", leaseId]);
}

/** After a page-browser call; not awaited by the caller, so the bot never waits for it. */
export function capTabs(run: ContainerRunner, debugPort: number): void {
  void runTabs(run, debugPort, ["cap"]);
}

/** Take control granted or released: tabs the user opened become the user's. */
export function protectUserTabs(run: ContainerRunner, debugPort: number): Promise<void> {
  return runTabs(run, debugPort, ["protect"]);
}
