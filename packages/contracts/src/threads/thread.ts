// Modified for the Krypton fork, October 2026: per-bot bundled skill catalog and the Memories page; subscription usage; usage logs; connection pins; mobile integration returns.
import * as z from "zod";
import { ComputerStatusSchema } from "../computers/computer.js";
import { Id } from "../ids.js";
import { RunSchema } from "../runs/runs.js";
import { GroupMemberSchema } from "../spaces/groups.js";
import { ThreadMessageSchema } from "./thread-message.js";

/** A run alert the server also pushes to phones, already filtered by the chat's mute settings. */
export const ChatAlertSchema = z.object({
  kind: z.enum(["completion", "failure", "help", "takeover"]),
  title: z.string(),
  body: z.string(),
  spaceId: Id,
  botId: Id,
  threadId: Id,
  groupId: Id.optional(),
  /** Set when the thread is a team-chat conversation's, which opens on its own page. */
  externalConversationId: Id.optional(),
  /** False for a reminder that is ordinary news: muting the chat hides it. */
  attention: z.boolean().optional(),
});
export type ChatAlert = z.infer<typeof ChatAlertSchema>;

export function chatAlertNeedsAttention(kind: ChatAlert["kind"]): boolean {
  return kind === "help" || kind === "takeover" || kind === "failure";
}

/** Selected-text excerpt carried by a reply; capped so a quote stays a quote. */
export const REPLY_QUOTE_MAX_LENGTH = 2_000;

/**
 * One chat message's text. Far above anything the composer produces, but bounded so one
 * oversized send cannot dominate persistence and every viewer's markdown processing.
 */
export const THREAD_MESSAGE_TEXT_MAX_LENGTH = 100_000;

/** Whether the server accepts this text: it counts UTF-16 code units, as `string.length` does. */
export function messageTextFits(text: string): boolean {
  return text.length <= THREAD_MESSAGE_TEXT_MAX_LENGTH;
}

/** Cap an excerpt at the quote limit without splitting a surrogate pair. */
export function truncateReplyQuote(value: string): string {
  const truncated = value.slice(0, REPLY_QUOTE_MAX_LENGTH);
  const last = truncated.charCodeAt(truncated.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? truncated.slice(0, -1) : truncated;
}

export const ThreadMessagePageSchema = z.object({
  threadId: Id,
  messages: z.array(ThreadMessageSchema),
  olderCursor: z.number().int().nonnegative().nullable(),
  coveredThroughSeq: z.number().int().nonnegative().optional(),
});
export type ThreadMessagePage = z.infer<typeof ThreadMessagePageSchema>;

/** One bot-to-bot exchange, newest page first; `total` comes with the first page only. */
export const PeerMessagePageSchema = z.object({
  threadId: Id,
  messages: z.array(ThreadMessageSchema),
  olderCursor: z.number().int().nonnegative().nullable(),
  total: z.number().int().nonnegative().optional(),
});
export type PeerMessagePage = z.infer<typeof PeerMessagePageSchema>;

export const ThreadSnapshotSchema = z.object({
  threadId: Id,
  spaceId: Id.optional(),
  cursor: z.number().int().min(-1),
  messages: z.array(ThreadMessageSchema),
  olderCursor: z.number().int().nonnegative().nullable(),
  botId: Id.optional(),
  groupId: Id.optional(),
  groupName: z.string().optional(),
  members: z.array(GroupMemberSchema).optional(),
  run: RunSchema.nullable(),
  activeRuns: z.array(RunSchema).optional(),
  /** Group event delivery can lag the run's end, including after a success cleared the banner. */
  latestTerminal: RunSchema.pick({ id: true, createdAt: true, completedAt: true }).optional(),
  computer: ComputerStatusSchema.optional(),
});
export type ThreadSnapshot = z.infer<typeof ThreadSnapshotSchema>;

/** Krypton fork: one plan window of a subscription sign-in, such as its 5-hour limit. */
export const SubscriptionUsageWindowSchema = z.object({
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.string().nullable(),
});
export type SubscriptionUsageWindow = z.infer<typeof SubscriptionUsageWindowSchema>;
/** Krypton fork: how much of a Claude or ChatGPT subscription's limits are used. */
export const SubscriptionUsageSchema = z.object({
  fiveHour: SubscriptionUsageWindowSchema.nullable(),
  weekly: SubscriptionUsageWindowSchema.nullable(),
  /** "expired": the provider refused the sign-in; "unavailable": no answer this time. */
  state: z.enum(["ok", "expired", "unavailable"]),
  checkedAt: z.string(),
  /** The plan read in the same poll; null when the provider does not say. */
  planTier: z.string().max(40).nullable().optional(),
});
export type SubscriptionUsage = z.infer<typeof SubscriptionUsageSchema>;

/**
 * Krypton fork: how full the chat's context was at its latest main answer call (prompt tokens,
 * cache included, plus the visible reply). Null when nothing was recorded since the chat began
 * or was cleared. The context window is resolved by the client from the catalog/connection.
 */
export const ThreadContextUsageSchema = z
  .object({
    provider: z.string(),
    model: z.string(),
    /** The run's own model choice, a fallback key when the served id differs. */
    runProvider: z.string().nullable(),
    runModel: z.string().nullable(),
    /** The member's connection that served the call; null for the deployment's own model. */
    modelCredentialId: z.string().nullable(),
    usedTokens: z.number().int().nonnegative(),
    recordedAt: z.string(),
  })
  .nullable();
export type ThreadContextUsage = z.infer<typeof ThreadContextUsageSchema>;
