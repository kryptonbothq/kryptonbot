// Modified for the Krypton fork, October 2026: per-bot bundled skill catalog and the Memories page; subscription usage; usage logs; connection pins; mobile integration returns.
import * as z from "zod";
import { Id } from "../ids.js";

export const UsageRecordSchema = z.object({
  id: Id,
  botId: Id.nullable(),
  runId: Id.nullable(),
  provider: z.string(),
  model: z.string(),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  cacheReadTokens: z.number().int().nullable().optional(),
  cacheWriteTokens: z.number().int().nullable().optional(),
  cacheWrite1hTokens: z.number().int().nullable().optional(),
  reasoningTokens: z.number().int().nullable().optional(),
  totalTokens: z.number().int().nullable().optional(),
  costUsd: z.number().nonnegative().nullable().optional(),
  costSource: z.string().nullable().optional(),
  pricingVersion: z.string().nullable().optional(),
  usageSource: z.string().nullable().optional(),
  callId: z.string().nullable().optional(),
  operationId: z.string().nullable().optional(),
  operationKind: z
    .enum(["answer", "setup", "retrieval", "subagent", "compaction", "image", "video"])
    .optional(),
  parentRunId: z.string().nullable().optional(),
  agentId: z.string().nullable().optional(),
  createdAt: z.string(),
});

export type UsageRecord = z.infer<typeof UsageRecordSchema>;

/** One recorded model call in Settings > Logs. Slim: the prompt and reply stay in the thread. */
export const UsageLogSchema = z.object({
  id: Id,
  createdAt: z.string(),
  botId: Id.nullable(),
  runId: Id.nullable(),
  provider: z.string(),
  model: z.string(),
  operationKind: z.enum(["answer", "setup", "retrieval", "subagent", "compaction", "image", "video"]),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  cacheReadTokens: z.number().int().nullable(),
  cacheWriteTokens: z.number().int().nullable(),
  reasoningTokens: z.number().int().nullable(),
  totalTokens: z.number().int().nullable(),
  costUsd: z.number().nullable(),
  latencyMs: z.number().int().nullable(),
  finishReason: z.string().nullable(),
  /** Served by the deployment's own OpenRouter key rather than a connection the member added. */
  viaDeploymentKey: z.boolean(),
  /** What the call took from the AI credits, in USD; null when it drew none. */
  creditsUsd: z.number().nullable(),
});
export type UsageLog = z.infer<typeof UsageLogSchema>;

/** The row plus what the list leaves out; `upstream` is fetched on demand, never stored. */
export const UsageLogDetailSchema = UsageLogSchema.extend({
  providerRequestId: z.string().nullable(),
  cacheWrite1hTokens: z.number().int().nullable(),
  costSource: z.string().nullable(),
  usageSource: z.string().nullable(),
  upstream: z
    .object({
      provider: z.string().nullable(),
      latencyMs: z.number().int().nullable(),
      finishReason: z.string().nullable(),
    })
    .nullable(),
});
export type UsageLogDetail = z.infer<typeof UsageLogDetailSchema>;

/** Token and cost totals are null when any counted call lacks that figure. */
const UsageTotalsSchema = z.object({
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  totalTokens: z.number().nullable().optional(),
  costUsd: z.number().nullable().optional(),
  modelCalls: z.number().optional(),
});
/** Sums over only the calls that reported a figure, and how many did. */
const UsageTrackedSchema = z.object({
  trackedTokens: z.number().optional(),
  tokenCalls: z.number().optional(),
  trackedCostUsd: z.number().optional(),
  costCalls: z.number().optional(),
});
export const UsageSummarySchema = UsageTotalsSchema.merge(UsageTrackedSchema).extend({
  runs: z.number(),
  /** The first recorded call; the summary covers everything since. */
  since: z.string().nullable().optional(),
  models: z
    .array(
      UsageTotalsSchema.required()
        .merge(UsageTrackedSchema)
        .extend({ provider: z.string(), model: z.string() }),
    )
    .optional(),
  /**
   * The same per model connection. `credentialId` is null when no connection of the member's
   * served the calls (the deployment's own model, or calls from before this was recorded); `label` is null
   * when that connection was removed.
   */
  connections: z
    .array(
      UsageTotalsSchema.required().merge(UsageTrackedSchema).extend({
        credentialId: z.string().nullable(),
        provider: z.string(),
        label: z.string().nullable(),
      }),
    )
    .optional(),
});
export type UsageSummary = z.infer<typeof UsageSummarySchema>;

export const UsageDateRangeSchema = z.enum(["today", "7d", "30d", "all"]);
export type UsageDateRange = z.infer<typeof UsageDateRangeSchema>;

export const UsageBreakdownInputSchema = z.object({
  /** Omit to add up every Space the member belongs to. */
  spaceId: Id.optional(),
  /** Omit or null to include every bot. */
  botId: Id.nullish(),
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  range: UsageDateRangeSchema.default("30d"),
});
export type UsageBreakdownInput = z.infer<typeof UsageBreakdownInputSchema>;

export const UsageBreakdownModelSchema = UsageTotalsSchema.required().extend({
  provider: z.string(),
  model: z.string(),
  /** Input read from the provider's cache, which `inputTokens` leaves out; null when any call lacks the figure. */
  cachedTokens: z.number().nullable(),
});

export const UsageBreakdownPointSchema = UsageTotalsSchema.required().extend({
  /** The bucket's first day in the member's timezone, YYYY-MM-DD. */
  date: z.string(),
});

export const UsageBreakdownBotSchema = z.object({
  id: Id,
  /** Null for a bot removed without a record of its name. */
  name: z.string().nullable(),
  deleted: z.boolean(),
  runs: z.number(),
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  totalTokens: z.number().nullable(),
  costUsd: z.number().nullable(),
  modelCalls: z.number(),
});
export type UsageBreakdownBot = z.infer<typeof UsageBreakdownBotSchema>;

export const UsageBreakdownRoutineSchema = UsageTotalsSchema.required().extend({
  /**
   * Null for everything no routine started: chats, messages from other bots, background work,
   * and the runs of a routine that was since deleted.
   */
  id: Id.nullable(),
  name: z.string().nullable(),
  /** The routine's bot, which tells two routines with one name apart. */
  botName: z.string().nullable(),
  runs: z.number(),
});

export const UsageBreakdownSchema = z.object({
  range: UsageDateRangeSchema,
  /** Each bot with usage in the range, for the bot selector. */
  bots: z.array(UsageBreakdownBotSchema),
  /** Every model used in the range, for the model selector. */
  modelOptions: z.array(z.object({ provider: z.string(), model: z.string() })),
  totals: UsageTotalsSchema.required().extend({
    runs: z.number(),
    /** The token total adds up only the calls that reported a count; some did not. */
    tokensPartial: z.boolean().optional(),
  }),
  models: z.array(UsageBreakdownModelSchema),
  /** The selection split by the routine that started each run, largest first. */
  routines: z.array(UsageBreakdownRoutineSchema),
  /** One point per day, or per month for an all-time history longer than two months. */
  overTimeUnit: z.enum(["day", "month"]),
  overTime: z.array(UsageBreakdownPointSchema),
});
export type UsageBreakdown = z.infer<typeof UsageBreakdownSchema>;

/** One rolling allowance of a model subscription the member signed in with. */
export const PlanLimitWindowSchema = z.object({
  period: z.enum(["session", "week", "month"]),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.string().nullable(),
});
export type PlanLimitWindow = z.infer<typeof PlanLimitWindowSchema>;
/** A subscription connection's allowances, as its provider last reported them. */
export const PlanLimitsSchema = z.object({
  credentialId: z.string(),
  /** The subscription's name. */
  name: z.string(),
  /** The connection's own name, which tells two sign-ins to one subscription apart. */
  label: z.string(),
  windows: z.array(PlanLimitWindowSchema).min(1),
});
export type PlanLimits = z.infer<typeof PlanLimitsSchema>;

/**
 * How used the subscription with the most room is. Each one is only as open as its fullest
 * allowance, so a nearly spent session on one plan does not read as the member being out.
 */
export function planUsagePercent(plans: readonly PlanLimits[]): number | null {
  if (!plans.length) return null;
  return Math.min(
    ...plans.map((plan) => Math.max(...plan.windows.map((window) => window.usedPercent))),
  );
}
