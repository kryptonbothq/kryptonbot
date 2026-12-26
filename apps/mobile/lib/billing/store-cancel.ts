// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { bestEffort } from "@krypton/logging/best-effort";
import { rpc } from "../api/api";

/** Whether an app store keeps billing after the account goes, until the subscriber cancels there. */
export async function storeCancelRequired(): Promise<boolean> {
  const read = await bestEffort("read billing before deletion", rpc("billing/accountDeletion"));
  return read?.storeCancelRequired === true;
}
