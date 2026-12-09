// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type {
  MessageAuthor,
  MessageBlock,
  PeerMessagePage,
  ThreadMessage,
  ThreadMessagePage,
} from "@krypton/contracts";
import { MessageBlock as MessageBlockSchema } from "@krypton/contracts";
import {
  BACKGROUND_HELPER_TRIGGER,
  BACKGROUND_RUN_TRIGGERS,
  callIdFromClientNonce,
  isBackgroundInputBlock,
  isBackgroundRunTrigger,
  isPeerBlockWith,
  isPeerReceiptBlocks,
  PEER_PAGE_SIZE,
  isPeerReplyBlock,
} from "@krypton/core";
import { messageReplyPreview } from "@krypton/core/message-quote";
import type { Prisma, PrismaClient } from "@krypton/db";
import { loadMessageAuthors, storedMessageBlocks, storedReplyQuotes } from "@krypton/db";

type MessageDb = PrismaClient | Prisma.TransactionClient;

const replySelection = {
  threadId: true,
  role: true,
  botId: true,
  authorUserId: true,
  blocks: true,
} as const;

export async function loadMessagePage(
  prisma: MessageDb,
  threadId: string,
  before: number | undefined,
  pageSize: number,
  around?: { messageId?: string; seq?: number },
  includePeerRuns = false,
  includePeerReceipts = false,
): Promise<ThreadMessagePage> {
  if (around) {
    let targetSeq = around.seq;
    if (targetSeq === undefined && around.messageId) {
      const row = await prisma.message.findFirst({
        where: { id: around.messageId, threadId },
        select: { seq: true },
      });
      targetSeq = row?.seq;
    }
    if (targetSeq !== undefined) {
      const half = Math.floor(pageSize / 2);
      const minSeq = Math.max(0, targetSeq - half);
      const maxSeq = targetSeq + half;
      const rows = await prisma.message.findMany({
        where: { threadId, seq: { gte: minSeq, lte: maxSeq } },
        orderBy: { seq: "asc" },
        take: pageSize,
        include: { replyTo: { select: replySelection } },
      });
      const truncated = rows.length >= pageSize;
      const coveredThroughSeq = truncated ? (rows[rows.length - 1]?.seq ?? maxSeq) : maxSeq;
      const first = rows[0];
      const older = first
        ? await prisma.message.findFirst({
            where: { threadId, seq: { lt: first.seq } },
            select: { id: true },
          })
        : null;
      // Peer activity stays out of the normal transcript (including the
      // around target). Full peer history belongs in the bot-messages overlay
      // (includePeerRuns).
      const messages = includePeerRuns ? rows : await withoutPeerRunMessages(prisma, rows);
      return {
        threadId,
        messages: await toThreadMessages(prisma, messages),
        olderCursor: older ? (first?.seq ?? null) : null,
        coveredThroughSeq,
      };
    }
  }

  let cursor = before;
  while (true) {
    const rows = await prisma.message.findMany({
      where: {
        threadId,
        ...(cursor === undefined ? {} : { seq: { lt: cursor } }),
      },
      orderBy: { seq: "desc" },
      take: pageSize + 1,
      include: { replyTo: { select: replySelection } },
    });
    const hasOlder = rows.length > pageSize;
    const pageRows = rows.slice(0, pageSize).reverse();
    const visibleRows = includePeerRuns ? pageRows : await withoutPeerRunMessages(prisma, pageRows);
    // Web hides receipts client-side, so its receipt-only pages keep scanning.
    // Mobile explicitly retains them and must receive each page for pagination.
    const hasSubstantive = visibleRows.some(
      (row) => !isPeerReceiptBlocks(storedMessageBlocks(row)),
    );
    if (hasSubstantive || includePeerReceipts || !hasOlder || includePeerRuns) {
      return {
        threadId,
        messages: await toThreadMessages(prisma, visibleRows),
        olderCursor: hasOlder ? (pageRows[0]?.seq ?? null) : null,
      };
    }
    cursor = pageRows[0]?.seq;
  }
}

/**
 * Unanswered ask cards of waiting runs that later messages pushed off the first page. They ride
 * along with the snapshot so the question stays visible and answerable however much the bot
 * said since (peer and ticket runs keep posting in the same thread).
 */
export async function loadBuriedPendingAsks(
  prisma: MessageDb,
  threadId: string,
  runs: readonly { id: string; status: string }[],
  page: readonly ThreadMessage[],
): Promise<ThreadMessage[]> {
  const waitingRunIds = runs.filter((run) => run.status === "waiting_input").map((run) => run.id);
  const oldestShown = page[0]?.seq;
  if (waitingRunIds.length === 0 || oldestShown === undefined) return [];
  const rows = await prisma.message.findMany({
    where: {
      threadId,
      runId: { in: waitingRunIds },
      seq: { lt: oldestShown },
      // `kind` stays plain beside each sealed block.
      blocks: { array_contains: [{ kind: "ask" }] },
    },
    orderBy: { seq: "asc" },
    include: { replyTo: { select: replySelection } },
  });
  return (await toThreadMessages(prisma, rows)).filter((message) =>
    message.blocks.some((block) => block.kind === "ask" && block.status !== "answered"),
  );
}

/** The thread's messages with a card a waiting run still needs answered, oldest first. */
export async function loadWaitingAskMessages(
  prisma: PrismaClient,
  threadId: string,
): Promise<ThreadMessage[]> {
  // A background helper's card sits under the message that started it, as the snapshot finds it.
  const runs = await prisma.run.findMany({
    where: {
      status: "waiting_input",
      OR: [{ threadId }, { trigger: BACKGROUND_HELPER_TRIGGER, sourceMessage: { threadId } }],
    },
    select: { id: true },
  });
  if (runs.length === 0) return [];
  const rows = await prisma.message.findMany({
    where: { threadId, role: "bot", runId: { in: runs.map((run) => run.id) } },
    orderBy: { seq: "asc" },
    include: { replyTo: { select: replySelection } },
  });
  return toThreadMessages(
    prisma,
    rows.filter((row) =>
      storedMessageBlocks(row).some((block) => block.kind === "ask" && block.status !== "answered"),
    ),
  );
}

export async function loadAllMessages(
  prisma: PrismaClient,
  threadId: string,
  pageSize: number,
  { includePeerRuns = true }: { includePeerRuns?: boolean } = {},
): Promise<ThreadMessage[]> {
  const pages: ThreadMessage[][] = [];
  let before: number | undefined;
  do {
    const page = await loadMessagePage(
      prisma,
      threadId,
      before,
      pageSize,
      undefined,
      includePeerRuns,
    );
    pages.push(page.messages);
    before = page.olderCursor ?? undefined;
  } while (before !== undefined);
  return pages.reverse().flat();
}

/** Rows read per round trip while scanning a thread for one exchange. */
const PEER_SCAN_BATCH = 200;
/** `kind` stays plain beside each sealed block, so SQL can narrow to peer rows. */
const PEER_KIND_FILTER = {
  OR: [
    { blocks: { array_contains: [{ kind: "bot_message_sent" }] } },
    { blocks: { array_contains: [{ kind: "bot_message_received" }] } },
  ],
};

function peerBlockCount(blocks: Prisma.JsonValue, peerBotId: string): number {
  return Array.isArray(blocks)
    ? (blocks as MessageBlock[]).filter((block) => isPeerBlockWith(block, peerBotId)).length
    : 0;
}

/**
 * One exchange with `peerBotId` from a bot thread: the newest `limit` rows (with the
 * exchange's total), the page before `before`, or rows after `after` for live polls.
 * Peer ids are sealed with the block, so SQL narrows to peer kinds on the (threadId, seq)
 * index and the peer match runs after decryption; paged scans stop once the page is full.
 */
export async function loadPeerMessagePage(
  prisma: MessageDb,
  threadId: string,
  peerBotId: string,
  { before, after, limit = PEER_PAGE_SIZE }: { before?: number; after?: number; limit?: number },
): Promise<PeerMessagePage> {
  const scan = async (order: "asc" | "desc", from: number | undefined, want?: number) => {
    const matched: Awaited<ReturnType<typeof prisma.message.findMany>> = [];
    let cursor = from;
    while (true) {
      const rows = await prisma.message.findMany({
        where: {
          threadId,
          ...PEER_KIND_FILTER,
          ...(cursor === undefined
            ? {}
            : { seq: order === "desc" ? { lt: cursor } : { gt: cursor } }),
        },
        orderBy: { seq: order },
        take: PEER_SCAN_BATCH,
      });
      for (const row of rows) {
        if (peerBlockCount(row.blocks, peerBotId) === 0) continue;
        matched.push(row);
        if (want !== undefined && matched.length >= want) return matched;
      }
      const last = rows.at(-1);
      if (rows.length < PEER_SCAN_BATCH || !last) return matched;
      cursor = last.seq;
    }
  };
  if (after !== undefined) {
    const rows = await scan("asc", after, limit);
    return { threadId, messages: await toThreadMessages(prisma, rows), olderCursor: null };
  }
  // ponytail: the first page scans the whole exchange for the header total. A peer-id column
  // filled on write (plus a backfill) would make this an indexed count if exchanges grow huge.
  const counting = before === undefined;
  const rows = await scan("desc", before, counting ? undefined : limit + 1);
  const page = rows.slice(0, limit).reverse();
  return {
    threadId,
    messages: await toThreadMessages(prisma, page),
    olderCursor: rows.length > limit ? (page[0]?.seq ?? null) : null,
    ...(counting
      ? { total: rows.reduce((sum, row) => sum + peerBlockCount(row.blocks, peerBotId), 0) }
      : {}),
  };
}

export async function withoutPeerRunMessages<
  T extends {
    id: string;
    runId: string | null;
    blocks: Prisma.JsonValue;
  },
>(prisma: MessageDb, rows: T[]): Promise<T[]> {
  const runIds = [...new Set(rows.flatMap((row) => (row.runId ? [row.runId] : [])))];
  if (runIds.length === 0) return rows;
  const runs = await prisma.run.findMany({
    where: {
      id: { in: runIds },
      trigger: { in: ["bot_message", ...BACKGROUND_RUN_TRIGGERS] },
    },
    select: { id: true, trigger: true },
  });
  const backgroundRunIds = new Set(
    runs.filter((run) => isBackgroundRunTrigger(run.trigger)).map((r) => r.id),
  );
  const peerRunIds = new Set(
    runs.filter((run) => !backgroundRunIds.has(run.id)).map((run) => run.id),
  );
  return rows.filter((row) => {
    if (!row.runId) return true;
    const blocks = storedMessageBlocks(row);
    if (backgroundRunIds.has(row.runId)) {
      // Ticket work stays off the transcript except existing user-input cards.
      return blocks.some(isBackgroundInputBlock);
    }
    if (!peerRunIds.has(row.runId)) return true;
    // Keep peer receipts (chips), ask cards, and the bot's reply content.
    return blocks.some(
      (block) =>
        block.kind === "bot_message_sent" ||
        block.kind === "bot_message_received" ||
        block.kind === "ask" ||
        isPeerReplyBlock(block) ||
        block.kind === "app",
    );
  });
}

type ThreadRunKind = "peer" | "background" | "ordinary";

export function createThreadRunClassifier(prisma: MessageDb) {
  const cache = new Map<string, Promise<ThreadRunKind>>();
  return async (runId: string | undefined): Promise<ThreadRunKind> => {
    if (!runId) return "ordinary";
    let kind = cache.get(runId);
    if (!kind) {
      kind = prisma.run
        .findUnique({ where: { id: runId }, select: { trigger: true } })
        .then((run) => {
          if (run?.trigger === "bot_message") return "peer";
          return isBackgroundRunTrigger(run?.trigger) ? "background" : "ordinary";
        });
      cache.set(runId, kind);
    }
    return kind;
  };
}

/** Peer-run SSE events that must still reach an open thread (terminals, waits, receipts, asks, text, charts, attachments). */
export function shouldForwardPeerThreadEvent(event: {
  type: string;
  payload: { blocks?: unknown };
}): boolean {
  if (
    event.type === "run.completed" ||
    event.type === "run.failed" ||
    event.type === "run.cancelled" ||
    event.type === "run.waiting_input" ||
    event.type === "computer.takeover.requested"
  ) {
    return true;
  }
  if (event.type !== "thread.message.created" && event.type !== "thread.message.updated") {
    return false;
  }
  const blocks = event.payload.blocks;
  return (
    Array.isArray(blocks) &&
    blocks.some(
      (block) =>
        !!block &&
        typeof block === "object" &&
        "kind" in block &&
        (block.kind === "bot_message_received" ||
          block.kind === "bot_message_sent" ||
          block.kind === "ask" ||
          isPeerReplyBlock(block) ||
          block.kind === "app"),
    )
  );
}

/**
 * A background run's chatter stays off the transcript: no starts, progress, steps,
 * or final text. An open thread still receives the state it needs to answer without
 * a reload — waiting input, computer takeover, and terminal run events — plus the
 * existing user-input cards.
 */
export function shouldForwardBackgroundThreadEvent(event: {
  type: string;
  payload: { blocks?: unknown };
}): boolean {
  if (
    event.type === "run.completed" ||
    event.type === "run.failed" ||
    event.type === "run.cancelled" ||
    event.type === "run.waiting_input" ||
    event.type === "computer.takeover.requested"
  ) {
    return true;
  }
  if (event.type !== "thread.message.created" && event.type !== "thread.message.updated") {
    return false;
  }
  const blocks = event.payload.blocks;
  return Array.isArray(blocks) && blocks.some(isBackgroundInputBlock);
}

type MessageRow = {
  id: string;
  threadId: string;
  seq: number;
  role: string;
  blocks: Prisma.JsonValue;
  botId: string | null;
  authorUserId?: string | null;
  replyToMessageId: string | null;
  replyQuote: string | null;
  replyQuotes?: Prisma.JsonValue;
  replyTo?: {
    threadId: string;
    role: string;
    botId: string | null;
    authorUserId?: string | null;
    blocks: Prisma.JsonValue;
  } | null;
  runId: string | null;
  clientNonce?: string | null;
  createdAt: Date;
};

async function toThreadMessages(prisma: MessageDb, rows: MessageRow[]): Promise<ThreadMessage[]> {
  const authors = await loadMessageAuthors(
    prisma,
    rows.flatMap((row) => [row.authorUserId, row.replyTo?.authorUserId]),
  );
  return rows.map((row) => toThreadMessage(row, authors));
}

function toThreadMessage(row: MessageRow, authors: Map<string, MessageAuthor>): ThreadMessage {
  const parent = row.replyTo?.threadId === row.threadId ? row.replyTo : null;
  const parsed = parent ? MessageBlockSchema.array().safeParse(parent.blocks) : undefined;
  const replyPreview =
    parent && parsed?.success
      ? messageReplyPreview(
          parsed.data,
          parent.role as ThreadMessage["role"],
          parent.botId ?? undefined,
          parent.authorUserId ? authors.get(parent.authorUserId) : undefined,
        )
      : row.replyToMessageId || row.replyQuote != null
        ? null
        : undefined;
  const author = row.authorUserId ? authors.get(row.authorUserId) : undefined;
  const replyQuotes = storedReplyQuotes(row);
  return {
    id: row.id,
    threadId: row.threadId,
    seq: row.seq,
    role: row.role as ThreadMessage["role"],
    blocks: storedMessageBlocks(row),
    botId: row.botId ?? undefined,
    ...(author ? { author } : {}),
    replyToMessageId: row.replyToMessageId ?? undefined,
    replyQuote: row.replyQuote ?? undefined,
    ...(replyQuotes.length ? { replyQuotes } : {}),
    replyPreview,
    runId: row.runId ?? undefined,
    callId: callIdFromClientNonce(row.clientNonce),
    createdAt: row.createdAt.toISOString(),
  };
}
