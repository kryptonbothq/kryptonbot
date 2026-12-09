// Added for the Krypton fork, November 2026 (App Store 1.2 / Google Play AI-generated content):
// "Report" on a bot reply. The thread is already resolved for the caller (resolveThreadTarget, so
// only a member of that chat can report in it); the message must be a bot reply in that thread.
// One row per person and message (a repeat answers ok and stores nothing new), at most
// REPORT_RATE per person per hour, and the deployment owner(s) (KRYPTON_ADMIN_EMAILS, else KRYPTON_OWNER_EMAIL) get an
// email with ids, reason and the person's note: never the reply's text or the reporter's address.
import type { TransactionalEmailProvider } from "@krypton/adapter-kit";
import type { Actor, KryptonMessageReportFields } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { ORPCError } from "@orpc/server";

export const KRYPTON_REPORT_RATE = { max: 10, windowMs: 60 * 60_000 };
const REASON_LABELS = {
  harmful: "Harmful or offensive",
  inaccurate: "Inaccurate",
  other: "Other",
} as const;

export interface KryptonMessageReportDeps {
  prisma: Pick<PrismaClient, "message" | "kryptonMessageReport">;
  email?: TransactionalEmailProvider;
  /** The deployment owner(s), from env.adminEmails; none means the report is stored and logged only. */
  adminEmails?: string[];
}

/** Per process; a restart forgets it. ponytail: move to Redis if the API runs several replicas. */
const allowed = fixedWindowLimiter(KRYPTON_REPORT_RATE.max, KRYPTON_REPORT_RATE.windowMs);

function fixedWindowLimiter(max: number, windowMs: number, maxKeys = 10_000) {
  const hits = new Map<string, { start: number; count: number }>();
  return (key: string, now = Date.now()): boolean => {
    const hit = hits.get(key);
    if (!hit || now - hit.start >= windowMs) {
      if (hits.size >= maxKeys) {
        for (const [stale, value] of hits) if (now - value.start >= windowMs) hits.delete(stale);
        if (hits.size >= maxKeys) hits.clear();
      }
      hits.set(key, { start: now, count: 1 });
      return true;
    }
    hit.count += 1;
    return hit.count <= max;
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "P2002";
}

export async function reportKryptonMessage(
  deps: KryptonMessageReportDeps,
  actor: Pick<Actor, "userId" | "spaceId">,
  threadId: string,
  input: KryptonMessageReportFields,
  limit: (key: string) => boolean = allowed,
): Promise<{ ok: true }> {
  const message = await deps.prisma.message.findFirst({
    where: { id: input.messageId, threadId },
    select: { id: true, role: true, botId: true },
  });
  if (message?.role !== "bot") throw new ORPCError("NOT_FOUND");
  if (!limit(actor.userId)) throw new ORPCError("TOO_MANY_REQUESTS");
  const note = input.note?.trim() || null;
  try {
    await deps.prisma.kryptonMessageReport.create({
      data: {
        userId: actor.userId,
        spaceId: actor.spaceId,
        threadId,
        messageId: message.id,
        botId: message.botId,
        reason: input.reason,
        note,
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: true };
    throw error;
  }
  getLogger().info("krypton.message_reported", {
    messageId: message.id,
    botId: message.botId,
    reason: input.reason,
  });
  await notifyOwners(deps, {
    spaceId: actor.spaceId,
    messageId: message.id,
    botId: message.botId,
    reason: input.reason,
    note,
  });
  return { ok: true };
}

async function notifyOwners(
  deps: KryptonMessageReportDeps,
  report: {
    spaceId: string;
    messageId: string;
    botId: string | null;
    reason: KryptonMessageReportFields["reason"];
    note: string | null;
  },
): Promise<void> {
  const to = deps.adminEmails ?? [];
  if (!deps.email || to.length === 0) {
    getLogger().warn("krypton.message_report_unnotified", { messageId: report.messageId });
    return;
  }
  const lines = [
    "A bot reply was reported.",
    "",
    `Reason: ${REASON_LABELS[report.reason]}`,
    `Note: ${report.note ?? "(none)"}`,
    `Workspace: ${report.spaceId}`,
    `Bot: ${report.botId ?? "(unknown)"}`,
    `Message: ${report.messageId}`,
  ];
  const text = lines.join("\n");
  await Promise.all(
    to.map((address) =>
      deps.email!.send({
        to: address,
        subject: `Reported bot reply: ${REASON_LABELS[report.reason]}`,
        text,
        html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`,
      }),
    ),
  ).catch((error: unknown) => {
    // The report is saved; a mail outage must not fail the person's request.
    getLogger().error("krypton.message_report_email", error, { messageId: report.messageId });
  });
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );
}
