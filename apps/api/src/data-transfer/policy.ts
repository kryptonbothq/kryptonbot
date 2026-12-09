import type { ResolvedExportScope } from "@krypton/adapters";
import type { DataTransferImportOptions, DataTransferOutcome } from "@krypton/contracts";

/** A scope's identity for "since last export": the same kind over the same workspaces and bots. */
export function scopeKey(scope: Pick<ResolvedExportScope, "kind" | "workspaces" | "botIds">) {
  const ids = (values: string[] | undefined) => [...(values ?? [])].sort().join(",");
  return `${scope.kind}|${ids(scope.workspaces.map((space) => space.id))}|${ids(scope.botIds)}`;
}

/**
 * A retry's options. The first run's bot pick was fitted to the plan at that time; after an
 * upgrade the plan decides again, so "upgrade, then retry" brings the waiting bots in.
 */
export function retryImportOptions(parent: DataTransferImportOptions, only: DataTransferOutcome[]) {
  const { selectedBotSids: _picked, ...kept } = parent;
  return { ...kept, retryOnly: only };
}
