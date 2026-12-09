import type {
  DataTransferConflictPolicy,
  DataTransferEntityKind,
  DataTransferReason,
} from "@krypton/contracts";

/** What the importer does with one archive row (§7.4). */
export type ConflictDecision =
  | { action: "create" }
  | { action: "update" }
  | { action: "duplicate" }
  | { action: "skip"; reason: DataTransferReason };

export interface ExistingMapping {
  /** The local row the source row was imported to; false when that row has since been removed. */
  targetExists: boolean;
  sourceUpdatedAt: Date | null;
}

/**
 * Mapped rows follow the policy; "newer" compares the source's own clocks (the time stored with
 * the mapping), never destination times, so clock skew between instances cannot flip it.
 * Unmapped rows are created; a name already taken gets " (imported)".
 */
export function decideConflict(input: {
  mapping: ExistingMapping | null;
  policy: DataTransferConflictPolicy;
  sourceUpdatedAt: Date | null;
  nameTaken?: boolean;
}): ConflictDecision {
  const { mapping, policy, sourceUpdatedAt } = input;
  if (!mapping?.targetExists) {
    if (policy === "duplicate" || input.nameTaken) return { action: "duplicate" };
    return { action: "create" };
  }
  if (policy === "duplicate") return { action: "duplicate" };
  if (policy === "skip") return { action: "skip", reason: "unchanged" };
  const known = mapping.sourceUpdatedAt?.getTime() ?? null;
  const incoming = sourceUpdatedAt?.getTime() ?? null;
  if (incoming === null || known === null) return { action: "update" };
  if (incoming > known) return { action: "update" };
  return { action: "skip", reason: incoming === known ? "unchanged" : "destination_newer" };
}

/** Defaults per entity (§3): content that only grows is skipped when mapped, settings update. */
export const DEFAULT_CONFLICT_POLICY: Record<DataTransferEntityKind, DataTransferConflictPolicy> = {
  workspaces: "skip",
  skills: "skip",
  mcpServers: "skip",
  botSections: "skip",
  bots: "update",
  groups: "update",
  routines: "update",
  threads: "skip",
  messages: "skip",
  memoryDocuments: "update",
  semanticMemory: "skip",
  connections: "skip",
};

/** A free name for an imported row: "Name (imported)", then "Name (imported 2)" and so on. */
export function importedName(name: string, taken: ReadonlySet<string>, max = 80): string {
  const lower = new Set([...taken].map((value) => value.toLowerCase()));
  if (!lower.has(name.toLowerCase())) return name;
  for (let n = 1; n < 1000; n += 1) {
    const suffix = n === 1 ? " (imported)" : ` (imported ${n})`;
    const candidate = `${name.slice(0, max - suffix.length)}${suffix}`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return `${name.slice(0, max - 9)} (${Date.now() % 10_000})`;
}

/**
 * Which bots fit a plan limit: the user's pick when given (trimmed to the limit), otherwise the
 * most recently updated first. Returns the sids to import; the rest become `over_plan_limit`.
 */
export function fitBotsToPlan(
  bots: ReadonlyArray<{ sid: string; updatedAt: string | null }>,
  limit: number | null,
  selected?: readonly string[],
): Set<string> {
  const pool = selected ? bots.filter((bot) => selected.includes(bot.sid)) : [...bots];
  if (limit === null) return new Set(pool.map((bot) => bot.sid));
  const ordered = selected
    ? pool
    : pool.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  return new Set(ordered.slice(0, Math.max(0, limit)).map((bot) => bot.sid));
}

/** Overall percent from per-entity counts; finished entities count fully. */
export function progressPercent(
  byEntity: Partial<Record<DataTransferEntityKind, { total: number; done: number }>>,
): number {
  let total = 0;
  let done = 0;
  for (const entry of Object.values(byEntity)) {
    if (!entry) continue;
    total += entry.total;
    done += Math.min(entry.done, entry.total);
  }
  return total === 0 ? 0 : Math.min(100, Math.round((done / total) * 1000) / 10);
}

export function makeSid(instanceId: string, id: string): string {
  return `${instanceId}:${id}`;
}

/** The archive's README.txt. Plain text: the person opening the zip reads this first. */
export function dataTransferReadme(input: {
  createdAt: string;
  edition: "free" | "cloud";
  incremental: boolean;
  counts: Partial<Record<DataTransferEntityKind, number>>;
}): string {
  const lines = Object.entries(input.counts)
    .filter(([, count]) => (count ?? 0) > 0)
    .map(([kind, count]) => `  ${kind}: ${count}`);
  return [
    "Krypton export",
    "==============",
    "",
    `Made ${input.createdAt} by Krypton ${input.edition === "cloud" ? "Cloud" : "Free"}.`,
    input.incremental
      ? "This is a catch-up file: it holds only what changed since the last export. Import the full export first, then this one."
      : "This is a full export.",
    "",
    "What's inside:",
    ...(lines.length ? lines : ["  nothing yet"]),
    "",
    "How to import:",
    "  Open Krypton, then Settings > Export & import > Import, and choose this zip.",
    "  It works between Krypton Free and Krypton Cloud in both directions.",
    "",
    "Not included:",
    "  API keys, passwords and app sign-ins. Add them again after importing.",
    "  Billing, plans and usage. Other members' private bots and chats.",
    input.incremental
      ? "  Rows deleted for good on the source can't be listed here; only archived ones are."
      : "",
    "",
    "Files are NDJSON (one JSON object per line). checksums.sha256 lists a SHA-256 per file.",
    "",
  ].join("\n");
}
