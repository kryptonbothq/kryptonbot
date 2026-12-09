import { Readable } from "node:stream";
import type { JobPublisher } from "@krypton/adapter-kit";
import type { DataTransferArchiveStore } from "@krypton/adapters";
import { dataTransferEnabled, maxUploadBytes } from "@krypton/adapters";
import type { Actor } from "@krypton/contracts";
import {
  DATA_TRANSFER_DOWNLOAD_PATH,
  DATA_TRANSFER_UPLOAD_PATH,
  DATA_TRANSFER_UPLOAD_TOKEN_HEADER,
} from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { runAsTenant } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import type { Context, Hono } from "hono";
import { verifyTransferToken } from "./tokens.js";

export interface DataTransferHttpDeps {
  prisma: PrismaClient;
  store: DataTransferArchiveStore;
  jobs: JobPublisher;
  secret: string;
  webOrigin: string;
  sessionActor: (request: Request) => Promise<Actor | null>;
  trustedOrigin: (origin: string) => boolean;
}

const JOB_ID = /^[0-9a-f-]{36}$/;

/** Uploads come from the app itself: a cross-site page cannot PUT here even with a token. */
function sameOriginWrite(c: Context, deps: DataTransferHttpDeps): boolean {
  const origin = c.req.header("origin");
  if (origin) return origin === new URL(deps.webOrigin).origin || deps.trustedOrigin(origin);
  return c.req.header("sec-fetch-site") === "same-origin";
}

const HEARTBEAT_EVERY_MS = 60_000;

/**
 * Counts bytes as they stream and stops at the declared size, so a lying client can't overfill.
 * A slow upload keeps beating, so the sweep never mistakes it for a lost job and validates early.
 */
async function* bounded(
  body: ReadableStream<Uint8Array>,
  limit: number,
  seen: { bytes: number },
  beat: () => Promise<unknown>,
) {
  const reader = body.getReader();
  let lastBeat = Date.now();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (Date.now() - lastBeat > HEARTBEAT_EVERY_MS) {
        lastBeat = Date.now();
        await beat();
      }
      seen.bytes += value.byteLength;
      if (seen.bytes > limit) throw new UploadTooLarge();
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

class UploadTooLarge extends Error {}

export function mountDataTransferHttpRoutes(app: Hono, deps: DataTransferHttpDeps): void {
  app.put(`${DATA_TRANSFER_UPLOAD_PATH}/:jobId`, async (c) => {
    c.header("cache-control", "no-store");
    if (!dataTransferEnabled()) return c.json({ error: "Not found" }, 404);
    if (!sameOriginWrite(c, deps)) return c.json({ error: "Forbidden" }, 403);
    const jobId = c.req.param("jobId");
    if (!JOB_ID.test(jobId)) return c.json({ error: "Not found" }, 404);
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Sign in again." }, 401);
    const claims = verifyTransferToken(
      deps.secret,
      c.req.header(DATA_TRANSFER_UPLOAD_TOKEN_HEADER),
      {
        purpose: "upload",
        jobId,
        userId: actor.userId,
      },
    );
    if (!claims?.bytes)
      return c.json({ error: "This upload link expired. Choose the file again." }, 403);
    const declared = Number(c.req.header("content-length"));
    if (!Number.isSafeInteger(declared) || declared !== claims.bytes)
      return c.json({ error: "The file size doesn't match." }, 400);
    if (declared > maxUploadBytes())
      return c.json({ error: "This file is larger than the import limit." }, 413);
    if (!c.req.raw.body) return c.json({ error: "The file is empty." }, 400);
    return runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, async () => {
      // Claim the job so a second PUT (or a replayed token) cannot write the same archive twice.
      const claimed = await deps.prisma.dataTransferJob.updateMany({
        where: { id: jobId, userId: actor.userId, kind: "import", status: "awaiting_upload" },
        data: { status: "queued", heartbeatAt: new Date() },
      });
      if (claimed.count !== 1) return c.json({ error: "This file was already uploaded." }, 409);
      const job = await deps.prisma.dataTransferJob.findUniqueOrThrow({ where: { id: jobId } });
      const seen = { bytes: 0 };
      try {
        await deps.store.write(
          job.archiveKey!,
          job.contextSpaceId,
          bounded(c.req.raw.body!, declared, seen, () =>
            deps.prisma.dataTransferJob.update({
              where: { id: jobId },
              data: { heartbeatAt: new Date() },
            }),
          ),
        );
        if (seen.bytes !== declared) throw new Error("short upload");
      } catch (error) {
        await deps.store.delete([job.archiveKey!]).catch(() => undefined);
        await deps.prisma.dataTransferJob.update({
          where: { id: jobId },
          data: { status: "awaiting_upload" },
        });
        if (error instanceof UploadTooLarge)
          return c.json({ error: "The file is larger than it said." }, 413);
        getLogger().warn("data transfer upload failed", {
          "job.id": jobId,
          error: error instanceof Error ? error.message : "unknown",
        });
        return c.json({ error: "The upload stopped. Try again." }, 400);
      }
      await deps.jobs.enqueue({
        name: "data_transfer.validate",
        payload: { jobId },
        replaceKey: `data_transfer:${jobId}`,
        maxAttempts: 3,
      });
      return c.body(null, 204);
    });
  });

  app.get(`${DATA_TRANSFER_DOWNLOAD_PATH}/:jobId`, async (c) => {
    c.header("cache-control", "no-store");
    if (!dataTransferEnabled()) return c.json({ error: "Not found" }, 404);
    const jobId = c.req.param("jobId");
    if (!JOB_ID.test(jobId)) return c.json({ error: "Not found" }, 404);
    // The link alone is not enough: the signed-in session must be the same person.
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "Sign in to download." }, 401);
    const claims = verifyTransferToken(deps.secret, c.req.query("token"), {
      purpose: "download",
      jobId,
      userId: actor.userId,
    });
    if (!claims) return c.json({ error: "This download link expired." }, 403);
    return runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, async () => {
      const job = await deps.prisma.dataTransferJob.findFirst({
        where: { id: jobId, userId: actor.userId, kind: "export" },
      });
      if (!job) return c.json({ error: "Not found" }, 404);
      if (!job.archiveKey || (job.expiresAt && job.expiresAt < new Date()))
        return c.json({ error: "This file was deleted. Export again." }, 410);
      const fileName = (job.fileName ?? `krypton-export-${job.id}.zip`).replace(/[^\w.-]/g, "_");
      const stream = Readable.toWeb(
        Readable.from(deps.store.read(job.archiveKey, job.contextSpaceId)),
      ) as ReadableStream;
      return new Response(stream, {
        headers: {
          "content-type": "application/zip",
          "content-disposition": `attachment; filename="${fileName}"`,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          ...(job.archiveBytes ? { "content-length": String(job.archiveBytes) } : {}),
        },
      });
    });
  });
}
