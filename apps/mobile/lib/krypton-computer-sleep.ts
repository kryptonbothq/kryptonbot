// Krypton fork, October 2026: the account's "Sleep when idle" computer setting, the same route the
// web Settings, Computer uses. Signed in with the bearer token; an older server answers 404.
import { authHeaders, currentApiBase, fetchMobileJson } from "./api/api";

export type KryptonComputerSleep = {
  enabled: boolean;
  idleMinutes: number;
  locked: "plan" | "admin" | "always_awake" | null;
  canManage: boolean;
};

const PATH = "/api/v1/krypton/computer-sleep";

export class KryptonComputerSleepError extends Error {
  constructor(readonly status: number) {
    super(`computer sleep ${status}`);
  }
}

async function call(init: RequestInit): Promise<KryptonComputerSleep> {
  const headers = await authHeaders();
  const { response, body } = await fetchMobileJson<KryptonComputerSleep>(
    `${currentApiBase()}${PATH}`,
    { ...init, headers: { ...headers, "content-type": "application/json" } },
  );
  if (!response.ok) throw new KryptonComputerSleepError(response.status);
  return body;
}

export function loadKryptonComputerSleep(): Promise<KryptonComputerSleep> {
  return call({ method: "GET" });
}

export function saveKryptonComputerSleep(enabled: boolean): Promise<KryptonComputerSleep> {
  return call({ method: "PUT", body: JSON.stringify({ enabled }) });
}

/** The line under the switch, as plain English keys for the catalogs. */
export function kryptonComputerSleepDetail(
  state: KryptonComputerSleep,
  t: (message: string, values?: Record<string, string | number>) => string,
): string {
  if (state.locked === "plan") return t("Included in Pro and Max");
  if (state.locked === "always_awake") return t("Computers on this server never sleep.");
  const main = state.enabled
    ? t("Sleeps after {minutes} minutes without use and wakes in a few seconds when needed.", {
        minutes: state.idleMinutes,
      })
    : t("Always awake: your computer keeps running between tasks.");
  if (state.locked === "admin") return `${main} ${t("Set by an administrator for your account.")}`;
  if (!state.canManage) return `${main} ${t("Only the account owner can change this.")}`;
  return main;
}
