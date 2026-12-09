import { createHash } from "node:crypto";
import type {
  DataTransferEntityKind,
  DataTransferManifest,
  DataTransferPreview,
} from "@krypton/contracts";
import {
  DATA_TRANSFER_ENTITY_KINDS,
  DATA_TRANSFER_FORMAT,
  DATA_TRANSFER_LINE_SCHEMAS,
  DATA_TRANSFER_SCHEMA_VERSION,
  DataTransferManifestSchema,
} from "@krypton/contracts";
import { readNdjson, ZipReadError } from "@krypton/core";
import type { Prisma } from "@krypton/db";
import { runAsSystem, runAsTenant } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import {
  ENTITY_FILES,
  entityFiles,
  entityPathMatches,
  KNOWN_EXTRA_FILES,
  openArchive,
} from "./archive-read.js";
import type { DataTransferDeps } from "./deps.js";
import { DATA_TRANSFER_CONFIRM_WINDOW_MS, emptyProgress } from "./service.js";

/** What validation stores on the job: enough to show the preview and to run the import. */
export interface ImportPreviewData {
  manifest: DataTransferManifest;
  workspaces: { sid: string; name: string }[];
  bots: { sid: string; name: string; updatedAt: string | null; workspaceSid: string }[];
  entities: DataTransferPreview["entities"] &
    Record<
      string,
      {
        total: number;
        new: number;
        update: number;
        unchanged: number;
        nameClash: number;
        deleted: number;
      }
    >;
  warnings: { code: string; text: string }[];
  invalidRows: { file: string; line: number; reason: string }[];
  corruptFiles: string[];
  semanticCount: number;
}

const MAX_INVALID = 100;
const MAX_LISTED_BOTS = 500;
const MANIFEST_BYTES = 1024 * 1024;

class ArchiveRefused extends Error {
  constructor(
    readonly code: "invalid_archive" | "unsupported_version" | "too_large" | "checksum_mismatch",
    message: string,
  ) {
    super(message);
  }
}

/** Reads the uploaded archive, checks it and saves a preview. Nothing touches user tables. */
export async function validateImport(deps: DataTransferDeps, jobId: string): Promise<void> {
  const job = await deps.prisma.dataTransferJob.findUnique({ where: { id: jobId } });
  if (job?.kind !== "import" || !job.archiveKey) return;
  if (job.status !== "queued" && job.status !== "validating") return;
  await runAsTenant({ spaceId: job.contextSpaceId, userId: job.userId }, async () => {
    await deps.prisma.dataTransferJob.update({
      where: { id: jobId },
      data: {
        status: "validating",
        heartbeatAt: new Date(),
        // Counted so the sweep gives up on a check that keeps failing (storage down, bad key).
        attempts: { increment: 1 },
        progress: emptyProgress("checking") as unknown as Prisma.InputJsonValue,
      },
    });
    let preview: ImportPreviewData;
    try {
      preview = await buildPreview(deps, job.archiveKey!, job.contextSpaceId, job.userId);
    } catch (error) {
      const refused =
        error instanceof ArchiveRefused
          ? { code: error.code, message: error.message }
          : error instanceof ZipReadError
            ? {
                code: error.reason === "too_large" ? "too_large" : "invalid_archive",
                message: error.message,
              }
            : null;
      if (!refused) throw error;
      await deps.prisma.dataTransferJob.update({
        where: { id: jobId },
        data: { status: "failed", error: refused, finishedAt: new Date() },
      });
      await deps.store.delete([job.archiveKey!]).catch(() => undefined);
      return;
    }
    await deps.prisma.dataTransferJob.update({
      where: { id: jobId },
      data: {
        status: "awaiting_confirm",
        manifest: preview.manifest as unknown as Prisma.InputJsonValue,
        preview: preview as unknown as Prisma.InputJsonValue,
        sourceInstanceId: preview.manifest.sourceInstanceId,
        incremental: preview.manifest.incremental
          ? (preview.manifest.incremental as unknown as Prisma.InputJsonValue)
          : undefined,
        progress: emptyProgress("ready") as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + DATA_TRANSFER_CONFIRM_WINDOW_MS),
        heartbeatAt: new Date(),
      },
    });
  });
}

async function buildPreview(
  deps: DataTransferDeps,
  key: string,
  archiveSpace: string,
  userId: string,
): Promise<ImportPreviewData> {
  const archive = await openArchive(deps, key, archiveSpace);
  try {
    const { zip } = archive;
    const manifestEntry = zip.get("manifest.json");
    if (!manifestEntry) throw new ArchiveRefused("invalid_archive", "This isn't a Krypton export.");
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(await zip.readAll(manifestEntry, MANIFEST_BYTES)));
    } catch (error) {
      if (error instanceof ZipReadError) throw error;
      throw new ArchiveRefused("invalid_archive", "This isn't a Krypton export.");
    }
    const format = (raw as { format?: unknown; schemaVersion?: unknown }) ?? {};
    if (format.format !== DATA_TRANSFER_FORMAT)
      throw new ArchiveRefused("invalid_archive", "This isn't a Krypton export.");
    if (
      typeof format.schemaVersion === "number" &&
      format.schemaVersion > DATA_TRANSFER_SCHEMA_VERSION
    )
      throw new ArchiveRefused(
        "unsupported_version",
        "This file was made by a newer Krypton. Update Krypton to import it.",
      );
    const parsed = DataTransferManifestSchema.safeParse(raw);
    if (!parsed.success)
      throw new ArchiveRefused("invalid_archive", "The export's manifest is damaged.");
    const manifest = parsed.data;

    const checksums = new Map<string, string>();
    const checksumEntry = zip.get("checksums.sha256");
    if (checksumEntry) {
      const text = new TextDecoder().decode(await zip.readAll(checksumEntry, 4 * 1024 * 1024));
      for (const line of text.split("\n")) {
        const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line.trim());
        if (match) checksums.set(match[2]!, match[1]!);
      }
    }

    const warnings: ImportPreviewData["warnings"] = [];
    const known = new Set<string>(KNOWN_EXTRA_FILES);
    const unknown = zip.entries.filter(
      (entry) =>
        !known.has(entry.path) &&
        !DATA_TRANSFER_ENTITY_KINDS.some((kind) => entityPathMatches(kind, entry.path)),
    );
    if (unknown.length)
      warnings.push({
        code: "unknown_files",
        text: `${unknown.length} files from a newer version will be ignored.`,
      });
    for (const kind of Object.keys(manifest.entities)) {
      if (!(DATA_TRANSFER_ENTITY_KINDS as readonly string[]).includes(kind))
        warnings.push({
          code: "unknown_entity",
          text: `"${kind}" isn't supported here and will be skipped.`,
        });
    }

    const invalidRows: ImportPreviewData["invalidRows"] = [];
    const corruptFiles: string[] = [];
    const workspaces: ImportPreviewData["workspaces"] = [];
    const bots: ImportPreviewData["bots"] = [];
    const lineSids = new Map<DataTransferEntityKind, Map<string, string | null>>();
    const entities: ImportPreviewData["entities"] = {} as ImportPreviewData["entities"];
    for (const kind of DATA_TRANSFER_ENTITY_KINDS) {
      const stats = { total: 0, new: 0, update: 0, unchanged: 0, nameClash: 0, deleted: 0 };
      const sids = new Map<string, string | null>();
      for (const entry of entityFiles(zip, kind)) {
        const hash = createHash("sha256");
        const schema = DATA_TRANSFER_LINE_SCHEMAS[kind];
        const counted = { total: 0, deleted: 0 };
        const tapped = (async function* () {
          for await (const chunk of zip.open(entry)) {
            hash.update(chunk);
            yield chunk;
          }
        })();
        for await (const line of readNdjson(tapped)) {
          if ("error" in line) {
            if (invalidRows.length < MAX_INVALID)
              invalidRows.push({ file: entry.path, line: line.line, reason: line.error });
            continue;
          }
          const row = schema.safeParse(line.value);
          if (!row.success) {
            if (invalidRows.length < MAX_INVALID)
              invalidRows.push({ file: entry.path, line: line.line, reason: "invalid_row" });
            continue;
          }
          counted.total += 1;
          const value = row.data as {
            sid: string;
            deleted?: boolean;
            updatedAt?: string;
            name?: string;
            workspaceSid?: string;
          };
          if (value.deleted) counted.deleted += 1;
          if (kind !== "messages" && kind !== "semanticMemory")
            sids.set(value.sid, value.updatedAt ?? null);
          if (kind === "workspaces") workspaces.push({ sid: value.sid, name: value.name ?? "" });
          if (kind === "bots" && !value.deleted && bots.length < MAX_LISTED_BOTS)
            bots.push({
              sid: value.sid,
              name: value.name ?? "",
              updatedAt: value.updatedAt ?? null,
              workspaceSid: value.workspaceSid ?? "",
            });
        }
        const expected = checksums.get(entry.path);
        if (expected && expected !== hash.digest("hex")) {
          corruptFiles.push(entry.path);
          warnings.push({
            code: "checksum_mismatch",
            text: `Part of the file is corrupted (${entry.path}); it will be skipped.`,
          });
          continue;
        }
        stats.total += counted.total;
        stats.deleted += counted.deleted;
      }
      if (stats.total) {
        stats.new = stats.total;
        entities[kind] = stats;
      }
      lineSids.set(kind, sids);
    }

    // Rows imported before (into any of this person's workspaces) show as update or unchanged.
    const memberSpaces = (
      await deps.prisma.spaceMember.findMany({ where: { userId }, select: { spaceId: true } })
    ).map((row) => row.spaceId);
    for (const [kind, sids] of lineSids) {
      const stats = entities[kind];
      if (!stats || sids.size === 0) continue;
      const keys = [...sids.keys()];
      const rows = await runAsSystem("data transfer preview reads the person's own mappings", () =>
        deps.prisma.dataTransferMapping.findMany({
          where: {
            spaceId: { in: memberSpaces },
            entity: kind,
            sid: { in: keys.slice(0, 50_000) },
          },
          select: { sid: true, sourceUpdatedAt: true },
        }),
      );
      const seen = new Set<string>();
      for (const row of rows) {
        if (seen.has(row.sid)) continue;
        seen.add(row.sid);
        const incoming = sids.get(row.sid);
        const newer = incoming && row.sourceUpdatedAt && new Date(incoming) > row.sourceUpdatedAt;
        if (newer) stats.update += 1;
        else stats.unchanged += 1;
      }
      stats.new = Math.max(0, stats.total - stats.update - stats.unchanged);
    }

    if (manifest.incremental) {
      const base = manifest.incremental.baseExportId;
      const hasBase = base
        ? await runAsSystem("data transfer preview checks the person's own imports", () =>
            deps.prisma.dataTransferJob.count({
              where: {
                userId,
                kind: "import",
                sourceInstanceId: manifest.sourceInstanceId,
                status: { in: ["completed", "completed_with_issues"] },
              },
            }),
          )
        : 0;
      if (!hasBase)
        warnings.push({
          code: "catch_up_without_base",
          text: "This is a catch-up file. Import the full export first for complete results.",
        });
    }
    if (manifest.semanticMemory.note)
      warnings.push({ code: "semantic_memory", text: manifest.semanticMemory.note });

    return {
      manifest,
      workspaces,
      bots,
      entities,
      warnings,
      invalidRows,
      corruptFiles,
      semanticCount: entities.semanticMemory?.total ?? 0,
    };
  } finally {
    await archive
      .close()
      .catch((error: unknown) =>
        getLogger().warn("data transfer: temp cleanup", { error: String(error) }),
      );
  }
}

export { ENTITY_FILES };
