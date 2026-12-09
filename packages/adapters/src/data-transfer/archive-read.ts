import type { DataTransferEntityKind } from "@krypton/contracts";
import type { ZipEntry, ZipReader } from "@krypton/core";
import { openZip } from "@krypton/core";
import type { DataTransferDeps } from "./deps.js";

/** Archive file per entity; messages are one file per thread, split into parts when large. */
export const ENTITY_FILES: Record<Exclude<DataTransferEntityKind, "messages">, string> = {
  workspaces: "workspaces.ndjson",
  skills: "skills.ndjson",
  mcpServers: "mcp-servers.ndjson",
  botSections: "bot-sections.ndjson",
  bots: "bots.ndjson",
  groups: "groups.ndjson",
  routines: "routines.ndjson",
  threads: "threads.ndjson",
  memoryDocuments: "memory/documents.ndjson",
  semanticMemory: "memory/semantic.ndjson",
  connections: "connections.ndjson",
};

const MESSAGE_FILE = /^messages\/([\w-]{1,120})(?:\.(\d{1,6}))?\.ndjson$/;
export const KNOWN_EXTRA_FILES = new Set(["manifest.json", "checksums.sha256", "README.txt"]);

export function entityPathMatches(kind: DataTransferEntityKind, path: string): boolean {
  return kind === "messages" ? MESSAGE_FILE.test(path) : ENTITY_FILES[kind] === path;
}

/** The entity's files in reading order (message parts by thread, then part number). */
export function entityFiles(zip: ZipReader, kind: DataTransferEntityKind): ZipEntry[] {
  if (kind !== "messages") {
    const entry = zip.get(ENTITY_FILES[kind]);
    return entry ? [entry] : [];
  }
  return zip.entries
    .flatMap((entry) => {
      const match = MESSAGE_FILE.exec(entry.path);
      return match ? [{ entry, thread: match[1]!, part: Number(match[2] ?? 0) }] : [];
    })
    .sort((a, b) => (a.thread === b.thread ? a.part - b.part : a.thread < b.thread ? -1 : 1))
    .map((item) => item.entry);
}

/** The archive copied to local disk and opened; `close` removes the copy. */
export async function openArchive(deps: DataTransferDeps, key: string, spaceId: string) {
  const source = await deps.store.localCopy(key, spaceId);
  try {
    const zip = await openZip(source);
    return { zip, close: () => source.close() };
  } catch (error) {
    await source.close();
    throw error;
  }
}
