// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { RemoteDiskProvider } from "@krypton/adapter-kit";
import {
  ArchilRemoteDiskProvider,
  archilRemoteDiskConfigFromEnv,
} from "../providers/remote-disk/archil/archil-remote-disk.js";

/**
 * The remote computer home disk backend configured for this deployment, or undefined when
 * `REMOTE_DISK_PROVIDER` is unset or `none`.
 */
export function createRemoteDiskProvider(
  env: NodeJS.ProcessEnv = process.env,
): RemoteDiskProvider | undefined {
  const provider = env.REMOTE_DISK_PROVIDER?.trim().toLowerCase() || "none";
  if (provider === "none") return undefined;
  if (provider === "archil") {
    return new ArchilRemoteDiskProvider(archilRemoteDiskConfigFromEnv(env));
  }
  throw new Error('REMOTE_DISK_PROVIDER must be "none" or "archil"');
}
