// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { MessageBlock } from "@krypton/contracts";
import { foldPeerReplies } from "../messages/message-visibility.js";
import { isPeerReplyBlock, unreturnedPeerReplies } from "./peer-exchanges.js";

/** The fields peer exchanges read, so web and mobile message shapes both fit. */
type PeerSource = { id: string; createdAt: string; blocks: readonly MessageBlock[] };

export interface PeerMessage {
  messageId: string;
  direction: "sent" | "received";
  peerBotId: string;
  peerBotName: string;
  text: string;
  blocks?: MessageBlock[];
  createdAt: string;
}

export interface PeerConversation {
  peerBotId: string;
  peerBotName: string;
  messages: PeerMessage[];
  lastText: string;
  lastAt: string;
}

type PeerBlock = Extract<MessageBlock, { kind: "bot_message_sent" | "bot_message_received" }>;

export function isPeerBlock(block: MessageBlock): block is PeerBlock {
  return block.kind === "bot_message_sent" || block.kind === "bot_message_received";
}

export function peerMessagesFrom(messages: readonly PeerSource[]): PeerMessage[] {
  const collected: PeerMessage[] = [];
  const byId = new Map(messages.map((message, index) => [message.id, { message, index }]));
  for (const message of messages) {
    for (const block of message.blocks) {
      if (!isPeerBlock(block)) continue;
      const attachments =
        block.kind === "bot_message_received"
          ? message.blocks.filter((part) => part.kind === "file" || part.kind === "image")
          : [];
      collected.push(
        block.kind === "bot_message_sent"
          ? {
              messageId: message.id,
              direction: "sent",
              peerBotId: block.toBotId,
              peerBotName: block.toBotName,
              text: block.text,
              createdAt: message.createdAt,
            }
          : {
              messageId: message.id,
              direction: "received",
              peerBotId: block.fromBotId,
              peerBotName: block.fromBotName,
              text: block.text,
              ...(attachments.length ? { blocks: attachments } : {}),
              createdAt: message.createdAt,
            },
      );
    }
  }
  const transcript = foldPeerReplies(messages, { includePeerReceipts: true });
  for (const [markerId, replies] of unreturnedPeerReplies(transcript)) {
    const marker = byId.get(markerId)?.message;
    const wake = marker?.blocks.find((block) => block.kind === "bot_message_received");
    if (wake?.kind !== "bot_message_received") continue;
    for (const reply of replies) {
      const blocks = reply.blocks.filter(isPeerReplyBlock);
      collected.push({
        messageId: reply.id,
        direction: "sent",
        peerBotId: wake.fromBotId,
        peerBotName: wake.fromBotName,
        createdAt: reply.createdAt,
        blocks,
        text: blocks.flatMap((b) => (b.kind === "text" ? [b.text] : [])).join("\n"),
      });
    }
  }
  return collected.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) ||
      (byId.get(a.messageId)?.index ?? 0) - (byId.get(b.messageId)?.index ?? 0),
  );
}

/** One conversation per peer, most recently active first. */
export function peerConversations(messages: readonly PeerSource[]): PeerConversation[] {
  const byPeer = new Map<string, PeerConversation>();
  for (const peerMessage of peerMessagesFrom(messages)) {
    const existing = byPeer.get(peerMessage.peerBotId);
    if (existing) {
      existing.messages.push(peerMessage);
      // Names can change; the newest one wins.
      existing.peerBotName = peerMessage.peerBotName;
      existing.lastText = peerMessage.text;
      existing.lastAt = peerMessage.createdAt;
      continue;
    }
    byPeer.set(peerMessage.peerBotId, {
      peerBotId: peerMessage.peerBotId,
      peerBotName: peerMessage.peerBotName,
      messages: [peerMessage],
      lastText: peerMessage.text,
      lastAt: peerMessage.createdAt,
    });
  }
  return [...byPeer.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** True when the block is one leg of the exchange with `peerBotId`. */
export function isPeerBlockWith(block: MessageBlock, peerBotId: string): boolean {
  return (
    (block.kind === "bot_message_sent" && block.toBotId === peerBotId) ||
    (block.kind === "bot_message_received" && block.fromBotId === peerBotId)
  );
}

/** The exchange with one peer, oldest first. */
export function peerMessagesWith(
  messages: readonly PeerSource[],
  peerBotId: string,
): PeerMessage[] {
  return peerMessagesFrom(messages).filter((message) => message.peerBotId === peerBotId);
}

/**
 * Render keys that survive prepending older pages: message id plus the block's place within
 * that message (one row can carry several legs), never the position in the loaded window.
 */
export function keyedPeerMessages(
  messages: readonly PeerMessage[],
): (PeerMessage & { id: string })[] {
  const seen = new Map<string, number>();
  return messages.map((message) => {
    const occurrence = seen.get(message.messageId) ?? 0;
    seen.set(message.messageId, occurrence + 1);
    return { ...message, id: `${message.messageId}-${occurrence}` };
  });
}

/** Initial page size for a bot-to-bot exchange; older pages load on scroll. */
export const PEER_PAGE_SIZE = 50;

type PagedPeerSource = PeerSource & { seq: number };

/** The loaded window of one exchange: oldest-first rows, the cursor for the page before them, and the exchange's total. */
export interface PeerPageState<T extends PagedPeerSource> {
  messages: T[];
  olderCursor: number | null;
  total: number;
}

/** Prepends an older page; rows already loaded are kept once. */
export function withOlderPeerPage<T extends PagedPeerSource>(
  state: PeerPageState<T>,
  page: { messages: readonly T[]; olderCursor: number | null },
): PeerPageState<T> {
  const known = new Set(state.messages.map((message) => message.id));
  const older = page.messages.filter((message) => !known.has(message.id));
  return { ...state, messages: [...older, ...state.messages], olderCursor: page.olderCursor };
}

/** Appends rows that arrived after the newest one shown and grows the total by their peer messages. */
export function withNewerPeerMessages<T extends PagedPeerSource>(
  state: PeerPageState<T>,
  newer: readonly T[],
  peerBotId: string,
): PeerPageState<T> {
  const known = new Set(state.messages.map((message) => message.id));
  const added = newer.filter((message) => !known.has(message.id));
  if (!added.length) return state;
  return {
    ...state,
    messages: [...state.messages, ...added],
    total: state.total + peerMessagesWith(added, peerBotId).length,
  };
}

/** The live poll's cursor: only rows after this seq are fetched. */
export function newestPeerSeq(state: PeerPageState<PagedPeerSource>): number | undefined {
  return state.messages.at(-1)?.seq;
}

type PeerRun = { trigger: string; status: string; startedAt: string | null; createdAt: string };

/** What the replying bot is doing: the bot-message run it works on now, and how many wait behind it. */
export interface PeerReplyState {
  /** When the current run started; null while it is still queued. */
  since: string | null;
  /** Further bot messages queued behind the current run. */
  waiting: number;
}

/** Reads a peer exchange's reply state from the replying bot's active runs; null when it is idle. */
export function peerReplyState(runs: readonly PeerRun[]): PeerReplyState | null {
  const wakes = runs.filter((run) => run.trigger === "bot_message");
  const working = wakes.filter((run) => run.status === "running" || run.status === "leased");
  const queued = wakes.filter((run) => run.status === "queued");
  if (!working.length && !queued.length) return null;
  if (!working.length) return { since: null, waiting: queued.length - 1 };
  const since = working
    .map((run) => run.startedAt ?? run.createdAt)
    .reduce((earliest, at) => (at < earliest ? at : earliest));
  return { since, waiting: queued.length };
}

/** Whole minutes since `since`, or null under a minute (or for an unreadable time). */
export function peerWorkingMinutes(since: string | null, now: Date): number | null {
  if (!since) return null;
  const started = Date.parse(since);
  if (Number.isNaN(started)) return null;
  const minutes = Math.floor((now.getTime() - started) / 60_000);
  return minutes >= 1 ? minutes : null;
}
