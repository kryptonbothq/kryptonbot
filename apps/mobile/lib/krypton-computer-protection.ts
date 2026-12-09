// Krypton, 2026-11-12: the account's "Protect the computer's browser and screen" setting (owner
// ruling 2026-11-12, off by default), the same route the web Settings, Computer uses. Signed in
// with the bearer token; an older server answers 404.
import type { KryptonComputerProtectionView } from "@krypton/contracts";
import { authHeaders, currentApiBase, fetchMobileJson } from "./api/api";

const PATH = "/api/v1/krypton/computer-protection";

export class KryptonComputerProtectionError extends Error {
  constructor(readonly status: number) {
    super(`computer protection ${status}`);
  }
}

async function call(init: RequestInit): Promise<KryptonComputerProtectionView> {
  const headers = await authHeaders();
  const { response, body } = await fetchMobileJson<KryptonComputerProtectionView>(
    `${currentApiBase()}${PATH}`,
    { ...init, headers: { ...headers, "content-type": "application/json" } },
  );
  if (!response.ok) throw new KryptonComputerProtectionError(response.status);
  return body;
}

export function loadKryptonComputerProtection(): Promise<KryptonComputerProtectionView> {
  return call({ method: "GET" });
}

export function saveKryptonComputerProtection(
  enabled: boolean,
): Promise<KryptonComputerProtectionView> {
  return call({ method: "PUT", body: JSON.stringify({ enabled }) });
}

/** The line under the switch, as plain English keys for the catalogs. */
export function kryptonComputerProtectionDetail(
  state: KryptonComputerProtectionView,
  t: (message: string) => string,
): string {
  const main = t(
    "When on, bots can't stop programs, the browser or the screen on their computer. Off lets bots clean up stuck programs themselves.",
  );
  return state.canManage
    ? main
    : `${main} ${t("Only the account owner or an admin can change this.")}`;
}
