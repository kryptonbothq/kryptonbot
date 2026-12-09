import { runAsSystem } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import type { DataTransferDeps } from "./deps.js";
import { runExport } from "./export.js";
import { runImport } from "./import.js";
import {
  DATA_TRANSFER_HISTORY_DAYS,
  DATA_TRANSFER_MAX_ATTEMPTS,
  DATA_TRANSFER_STALE_MS,
  DATA_TRANSFER_UPLOAD_WINDOW_MS,
  instanceId,
} from "./service.js";
import { validateImport } from "./validate.js";

export * from "./archive-read.js";
export * from "./archive-store.js";
export type { DataTransferDeps } from "./deps.js";
export type { ResolvedExportScope } from "./export.js";
export { exportFileName, runExport } from "./export.js";
export { runImport } from "./import.js";
export * from "./service.js";
export type { ImportPreviewData } from "./validate.js";
export { validateImport } from "./validate.js";

const ORPHAN_AGE_MS = 2 * 86_400_000;
const SWEEP_EVERY_MS = 5 * 60_000;

/** Handlers for the three data transfer jobs. A failed run throws so the queue retries it. */
export function createDataTransferRunner(deps: DataTransferDeps) {
  let local: Promise<string> | undefined;
  const localInstance = () =>
    (local ??= runAsSystem("read the installation id", () => instanceId(deps.prisma)));
  return {
    export: (jobId: string) =>
      runAsSystem("load a data transfer job", () => runExport(deps, jobId)),
    validate: (jobId: string) =>
      runAsSystem("load a data transfer job", () => validateImport(deps, jobId)),
    import: async (jobId: string) => {
      const instance = await localInstance();
      return runAsSystem("load a data transfer job", () => runImport(deps, jobId, instance));
    },
  };
}

function jobFor(row: { id: string; kind: string; status: string }) {
  if (row.kind === "export")
    return { name: "data_transfer.export" as const, payload: { jobId: row.id } };
  if (row.status === "running")
    return { name: "data_transfer.import" as const, payload: { jobId: row.id } };
  return { name: "data_transfer.validate" as const, payload: { jobId: row.id } };
}

/**
 * The leader's sweep: re-runs jobs whose worker died, expires waiting uploads and previews,
 * deletes archives past retention and orphaned objects, and prunes old history.
 */
export function createDataTransferReconciler(
  deps: Pick<DataTransferDeps, "prisma" | "store" | "jobs" | "env">,
) {
  let lastRun = 0;
  // The job reconciler ticks often; this sweep lists storage, so it runs every 5 minutes.
  return async () => {
    if (Date.now() - lastRun < SWEEP_EVERY_MS) return;
    lastRun = Date.now();
    await runAsSystem("data transfer sweep across users", async () => {
      const now = Date.now();
      const db = deps.prisma.dataTransferJob;
      const stale = await db.findMany({
        where: {
          status: { in: ["queued", "validating", "running", "cancelling"] },
          archiveKey: { not: null },
          OR: [
            { heartbeatAt: { lt: new Date(now - DATA_TRANSFER_STALE_MS) } },
            { heartbeatAt: null, updatedAt: { lt: new Date(now - DATA_TRANSFER_STALE_MS) } },
          ],
        },
        take: 50,
      });
      // Exports have no archive until they finish, so look for them separately.
      const staleExports = await db.findMany({
        where: {
          kind: "export",
          status: { in: ["queued", "running", "cancelling"] },
          OR: [
            { heartbeatAt: { lt: new Date(now - DATA_TRANSFER_STALE_MS) } },
            { heartbeatAt: null, updatedAt: { lt: new Date(now - DATA_TRANSFER_STALE_MS) } },
          ],
        },
        take: 50,
      });
      for (const row of [...stale, ...staleExports]) {
        if (row.status === "cancelling") {
          await db.update({
            where: { id: row.id },
            data: { status: "cancelled", finishedAt: new Date() },
          });
          continue;
        }
        if (row.attempts >= DATA_TRANSFER_MAX_ATTEMPTS) {
          await db.update({
            where: { id: row.id },
            data: {
              status: "failed",
              finishedAt: new Date(),
              error: { code: "worker_lost", message: "The job stopped responding. Try again." },
              // A file with no end date would never be swept; it goes on the next pass.
              ...(row.expiresAt ? {} : { expiresAt: new Date(now) }),
            },
          });
          continue;
        }
        await db.update({ where: { id: row.id }, data: { heartbeatAt: new Date() } });
        await deps.jobs
          .enqueue({ ...jobFor(row), replaceKey: `data_transfer:${row.id}`, maxAttempts: 1 })
          .catch((error: unknown) => getLogger().error("data transfer re-enqueue", error));
      }

      await db.updateMany({
        where: {
          status: "awaiting_upload",
          createdAt: { lt: new Date(now - DATA_TRANSFER_UPLOAD_WINDOW_MS) },
        },
        data: { status: "expired", finishedAt: new Date() },
      });

      const expiring = await db.findMany({
        where: {
          archiveKey: { not: null },
          expiresAt: { lt: new Date(now) },
          status: { notIn: ["running", "validating", "cancelling", "queued"] },
        },
        select: { id: true, archiveKey: true, status: true },
        take: 200,
      });
      for (const row of expiring) {
        // A retry shares its parent's file: it goes only when no other job still needs it.
        const sharing = await db.count({
          where: {
            archiveKey: row.archiveKey,
            id: { not: row.id },
            OR: [
              { status: { in: ["running", "validating", "cancelling", "queued"] } },
              { expiresAt: { gte: new Date(now) } },
            ],
          },
        });
        if (!sharing) {
          await deps.store
            .delete([row.archiveKey!])
            .catch((error: unknown) =>
              getLogger().warn("data transfer archive delete", { error: String(error) }),
            );
          // Finished siblings that pointed at the same file must not offer Retry on a gone file.
          await db.updateMany({
            where: { archiveKey: row.archiveKey, id: { not: row.id } },
            data: { archiveKey: null },
          });
        }
        await db.update({
          where: { id: row.id },
          data: {
            archiveKey: null,
            ...(row.status === "awaiting_confirm"
              ? { status: "expired", finishedAt: new Date() }
              : {}),
          },
        });
      }

      await db.deleteMany({
        where: {
          createdAt: { lt: new Date(now - DATA_TRANSFER_HISTORY_DAYS * 86_400_000) },
          archiveKey: null,
        },
      });

      // Checked against the jobs a page at a time, not one query per stored object.
      const orphans: string[] = [];
      let page: string[] = [];
      const checkPage = async () => {
        const known = new Set(
          (
            await db.findMany({
              where: { archiveKey: { in: page } },
              select: { archiveKey: true },
            })
          ).map((row) => row.archiveKey),
        );
        orphans.push(...page.filter((key) => !known.has(key)));
        page = [];
      };
      for await (const object of deps.store.list("data-transfer/")) {
        if (object.lastModified.getTime() > now - ORPHAN_AGE_MS) continue;
        page.push(object.key);
        if (page.length >= 200) await checkPage();
        if (orphans.length >= 100) break;
      }
      if (page.length && orphans.length < 100) await checkPage();
      if (orphans.length) await deps.store.delete(orphans.slice(0, 100));
    });
  };
}
