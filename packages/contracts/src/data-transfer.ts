import * as z from "zod";
import {
  BOT_DESCRIPTION_MAX_LENGTH,
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
} from "./bots/bot.js";
import { Id } from "./ids.js";
import { GROUP_NAME_MAX_LENGTH } from "./spaces/groups.js";
import { TEAM_CHAT_RULES_MAX_LENGTH } from "./threads/external-conversations.js";

/**
 * Settings > Export & import: the portable `krypton-export` archive and the RPC around it.
 * Every archive line is parsed with these schemas on import; unknown keys are stripped, so an
 * older importer reads a newer minor version.
 */

export const DATA_TRANSFER_FORMAT = "krypton-export" as const;
/** Bump on a breaking change; the importer supports 1..current. */
export const DATA_TRANSFER_SCHEMA_VERSION = 1;
export const DATA_TRANSFER_MINOR_VERSION = 0;

export const DATA_TRANSFER_LIMITS = {
  uploadBytes: 2 * 1024 * 1024 * 1024,
  entries: 200_000,
  inflatedBytes: 8 * 1024 * 1024 * 1024,
  ratio: 200,
  lineBytes: 4 * 1024 * 1024,
  fileBytes: 512 * 1024 * 1024,
  pathChars: 512,
  pathSegments: 32,
  runningExportsPerUser: 1,
  createsPerDay: 10,
  createsPerMinute: 3,
  retentionDays: 7,
  maxRetentionDays: 30,
  /** Semantic memories exported per job; past it the manifest says `partial`. */
  semanticMemoryCap: 100_000,
  /** Message lines per archive file before it is split into `<sid>.<n>.ndjson`. */
  messagesPerFile: 50_000,
} as const;

/** Entity kinds in import order (§7.4). The registry in core follows this list. */
export const DATA_TRANSFER_ENTITY_KINDS = [
  "workspaces",
  "skills",
  "mcpServers",
  "botSections",
  "bots",
  "groups",
  "routines",
  "threads",
  "messages",
  "memoryDocuments",
  "semanticMemory",
  "connections",
] as const;
export const DataTransferEntityKindSchema = z.enum(DATA_TRANSFER_ENTITY_KINDS);
export type DataTransferEntityKind = z.infer<typeof DataTransferEntityKindSchema>;

/** `<sourceInstanceId>:<row id>`, or `provider:<id>` / a content hash for semantic memory. */
export const Sid = z
  .string()
  .min(3)
  .max(200)
  .regex(/^[\w.:-]+$/);
export type Sid = z.infer<typeof Sid>;

const When = z.string().datetime({ offset: true });
const Text = (max: number) => z.string().max(max);

const RowBase = {
  sid: Sid,
  updatedAt: When.optional(),
  /** Incremental archives mark rows removed on the source. */
  deleted: z.boolean().optional(),
};

export const DataTransferScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("account") }),
  z.object({ kind: z.literal("workspaces"), workspaceIds: z.array(Id).min(1).max(50) }),
  z.object({
    kind: z.literal("bots"),
    workspaceId: Id,
    botIds: z.array(Id).min(1).max(200),
  }),
]);
export type DataTransferScope = z.infer<typeof DataTransferScopeSchema>;

export const DataTransferIncludeSchema = z.object({
  history: z.boolean(),
  semanticMemory: z.boolean(),
});
export type DataTransferInclude = z.infer<typeof DataTransferIncludeSchema>;

export const DataTransferEntityStatsSchema = z.object({
  count: z.number().int().min(0),
  deleted: z.number().int().min(0).default(0),
  files: z.array(z.string().max(512)).max(10_000),
});

export const SemanticMemoryExportStatusSchema = z.enum([
  "exported",
  "partial",
  "unavailable",
  "not_configured",
]);

export const DataTransferManifestSchema = z.object({
  format: z.literal(DATA_TRANSFER_FORMAT),
  schemaVersion: z.number().int().min(1),
  minorVersion: z.number().int().min(0),
  exportId: z.string().uuid(),
  sourceInstanceId: z.string().uuid(),
  sourceEdition: z.enum(["free", "cloud"]),
  appVersion: z.string().max(64),
  createdAt: When,
  scope: z.object({ kind: z.enum(["account", "workspaces", "bots"]) }),
  incremental: z.object({ baseExportId: z.string().uuid().nullable(), since: When }).nullable(),
  include: DataTransferIncludeSchema,
  /** Keyed by kind; kinds this version does not know are ignored with a warning. */
  entities: z.record(z.string().max(64), DataTransferEntityStatsSchema),
  semanticMemory: z.object({
    provider: z.string().max(64).nullable(),
    status: SemanticMemoryExportStatusSchema,
    note: z.string().max(500).optional(),
  }),
  totals: z.object({ items: z.number().int().min(0) }),
});
export type DataTransferManifest = z.infer<typeof DataTransferManifestSchema>;

// ---- Archive lines ---------------------------------------------------------------------------

export const WorkspaceLineSchema = z.object({ ...RowBase, name: Text(120).min(1) });
export const BotSectionLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  name: Text(120).min(1),
  position: z.number().int().default(0),
});
export const BotLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  name: Text(BOT_NAME_MAX_LENGTH).min(1),
  description: Text(BOT_DESCRIPTION_MAX_LENGTH).default(""),
  instructions: Text(BOT_INSTRUCTIONS_MAX_LENGTH).default(""),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  /** Cloud column; a free destination ignores it. */
  avatarSet: z.string().max(40).optional(),
  sectionSid: Sid.nullable().default(null),
  pinned: z.boolean().default(false),
  notifyOnFinish: z.boolean().default(true),
  modelProvider: z.string().max(120).nullable().default(null),
  modelId: z.string().max(200).nullable().default(null),
  thinkingLevel: z.string().max(40).nullable().default(null),
  disabledBuiltinTools: z.array(z.string().max(120)).max(200).default([]),
  teamChatRules: Text(TEAM_CHAT_RULES_MAX_LENGTH).default(""),
  archived: z.boolean().default(false),
});
export const GroupLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  name: Text(GROUP_NAME_MAX_LENGTH).min(1),
  pinned: z.boolean().default(false),
  sectionSid: Sid.nullable().default(null),
  memberBotSids: z.array(Sid).max(200).default([]),
});
export const ThreadLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  botSid: Sid.nullable().default(null),
  groupSid: Sid.nullable().default(null),
  createdAt: When,
});
export const MessageLineSchema = z.object({
  ...RowBase,
  threadSid: Sid,
  seq: z.number().int().min(0),
  role: z.enum(["user", "bot", "system"]),
  botSid: Sid.nullable().default(null),
  /** Message blocks as stored; the importer keeps portable kinds only (§3). */
  blocks: z.array(z.record(z.string(), z.unknown())).max(500),
  createdAt: When,
});
export const MemoryDocumentLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  /** "user" (the person's memory in that workspace) or "bot"; others import as "user". */
  scope: z.string().regex(/^[a-z_]{1,20}$/),
  botSid: Sid.nullable().default(null),
  path: Text(512).min(1),
  content: Text(1_000_000),
});
export const SemanticMemoryLineSchema = z.object({
  sid: Sid,
  workspaceSid: Sid,
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("shared") }),
    z.object({ kind: z.literal("bot"), botSid: Sid }),
  ]),
  content: Text(16_000).min(1),
  createdAt: When.optional(),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export const RoutineLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  botSid: Sid,
  name: Text(200).min(1),
  prompt: Text(20_000),
  crons: z.array(z.string().max(200)).max(20).default([]),
  timezone: z.string().max(64).default("UTC"),
  active: z.boolean().default(false),
  notify: z.boolean().default(true),
  webhookEnabled: z.boolean().default(false),
  githubEnabled: z.boolean().default(false),
  modelProvider: z.string().max(120).nullable().default(null),
  modelId: z.string().max(200).nullable().default(null),
  thinkingLevel: z.string().max(40).nullable().default(null),
  watch: z.record(z.string(), z.unknown()).nullable().default(null),
});
export const SkillLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  name: Text(120).min(1),
  description: Text(2_000).default(""),
  content: Text(200_000),
  files: z.record(z.string().max(512), z.string().max(200_000)).nullable().default(null),
});
export const McpServerLineSchema = z.object({
  ...RowBase,
  workspaceSid: Sid,
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9-]*$/),
  name: Text(120).min(1),
  description: Text(2_000).default(""),
  transport: z.enum(["http", "sse", "stdio", "streamable-http"]).or(z.string().max(40)),
  endpoint: z.string().max(2_048).nullable().default(null),
  command: z.string().max(1_024).nullable().default(null),
  args: z.array(z.string().max(2_048)).max(100).default([]),
  /** Variable names only; values are secrets and never exported. */
  envNames: z.array(z.string().max(200)).max(100).default([]),
  headerNames: z.array(z.string().max(200)).max(100).default([]),
  botSids: z.array(Sid).max(200).default([]),
});
export const ConnectionLineSchema = z.object({
  sid: Sid,
  workspaceSid: Sid,
  connector: z.string().max(64),
  provider: z.string().max(120),
  label: Text(200),
});

export const DATA_TRANSFER_LINE_SCHEMAS = {
  workspaces: WorkspaceLineSchema,
  skills: SkillLineSchema,
  mcpServers: McpServerLineSchema,
  botSections: BotSectionLineSchema,
  bots: BotLineSchema,
  groups: GroupLineSchema,
  routines: RoutineLineSchema,
  threads: ThreadLineSchema,
  messages: MessageLineSchema,
  memoryDocuments: MemoryDocumentLineSchema,
  semanticMemory: SemanticMemoryLineSchema,
  connections: ConnectionLineSchema,
} as const satisfies Record<DataTransferEntityKind, z.ZodType>;

export type DataTransferLine<K extends DataTransferEntityKind> = z.infer<
  (typeof DATA_TRANSFER_LINE_SCHEMAS)[K]
>;

// ---- Jobs, outcomes and reasons --------------------------------------------------------------

export const DataTransferStatusSchema = z.enum([
  "awaiting_upload",
  "queued",
  "validating",
  "awaiting_confirm",
  "running",
  "cancelling",
  "cancelled",
  "completed",
  "completed_with_issues",
  "failed",
  "expired",
]);
export type DataTransferStatus = z.infer<typeof DataTransferStatusSchema>;

export const DATA_TRANSFER_TERMINAL: ReadonlySet<DataTransferStatus> = new Set([
  "cancelled",
  "completed",
  "completed_with_issues",
  "failed",
  "expired",
]);

export const DataTransferOutcomeSchema = z.enum([
  "pending",
  "created",
  "updated",
  "skipped",
  "duplicated",
  "failed",
  "needs_setup",
  "over_plan_limit",
]);
export type DataTransferOutcome = z.infer<typeof DataTransferOutcomeSchema>;

export const DATA_TRANSFER_RETRYABLE: readonly DataTransferOutcome[] = [
  "failed",
  "needs_setup",
  "over_plan_limit",
];

export const DataTransferFixActionSchema = z.enum([
  "setup_memory",
  "retry_later",
  "upgrade_or_remove",
  "retry_after_parent",
  "open_providers",
  "open_mcp",
  "open_integrations",
  "reupload",
  "open_billing",
  "retry",
]);
export type DataTransferFixAction = z.infer<typeof DataTransferFixActionSchema>;

/** Machine reasons with the one fix the UI offers for each (§10). */
export const DATA_TRANSFER_REASONS = {
  memory_not_configured: "setup_memory",
  provider_unavailable: "retry_later",
  over_plan_limit: "upgrade_or_remove",
  parent_skipped: "retry_after_parent",
  parent_missing: null,
  needs_key: "open_providers",
  mcp_needs_setup: "open_mcp",
  // Krypton fork hook: a local (stdio) server is admin-only, so a member's import skips it.
  mcp_stdio_admin_only: null,
  reconnect_required: "open_integrations",
  invalid_row: null,
  unreadable_content: null,
  invalid_schedule: null,
  checksum_mismatch: "reupload",
  destination_newer: null,
  unchanged: null,
  name_conflict: null,
  cloud_only: null,
  account_restricted: "open_billing",
  no_access: null,
  internal: "retry",
} as const satisfies Record<string, DataTransferFixAction | null>;
export type DataTransferReason = keyof typeof DATA_TRANSFER_REASONS;
export const DataTransferReasonSchema = z.enum(
  Object.keys(DATA_TRANSFER_REASONS) as [DataTransferReason, ...DataTransferReason[]],
);

export function dataTransferFixAction(reason: DataTransferReason): DataTransferFixAction | null {
  return DATA_TRANSFER_REASONS[reason];
}

export const DataTransferConflictPolicySchema = z.enum(["skip", "update", "duplicate"]);
export type DataTransferConflictPolicy = z.infer<typeof DataTransferConflictPolicySchema>;

// ---- RPC -------------------------------------------------------------------------------------

const JobId = z.string().uuid();
const IdempotencyKey = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[\w-]+$/);

export const DataTransferExportInput = z.object({
  scope: DataTransferScopeSchema,
  include: DataTransferIncludeSchema.default({ history: true, semanticMemory: true }),
  incremental: z
    .discriminatedUnion("mode", [
      z.object({ mode: z.literal("full") }),
      z.object({ mode: z.literal("sinceLast") }),
      z.object({ mode: z.literal("sinceDate"), since: When }),
    ])
    .default({ mode: "full" }),
  idempotencyKey: IdempotencyKey,
});
export type DataTransferExportInput = z.infer<typeof DataTransferExportInput>;

export const DataTransferImportOptionsSchema = z.object({
  destination: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("newWorkspace"),
      name: z.string().trim().min(1).max(80).optional(),
    }),
    z.object({ kind: z.literal("existingWorkspace"), spaceId: Id }),
  ]),
  policies: z
    .partialRecord(DataTransferEntityKindSchema, DataTransferConflictPolicySchema)
    .default({}),
  selectedBotSids: z.array(Sid).max(500).optional(),
  include: DataTransferIncludeSchema.partial().default({}),
  semanticFallbackToBuiltIn: z.boolean().default(false),
  routinesOn: z.boolean().default(false),
  applyDeletions: z.boolean().default(false),
});
export type DataTransferImportOptions = z.infer<typeof DataTransferImportOptionsSchema>;

export const DataTransferEntityProgressSchema = z.object({
  total: z.number().int().min(0),
  done: z.number().int().min(0),
  failed: z.number().int().min(0),
  skipped: z.number().int().min(0),
  needsSetup: z.number().int().min(0),
});
export type DataTransferEntityProgress = z.infer<typeof DataTransferEntityProgressSchema>;

export const DataTransferProgressSchema = z.object({
  phase: z.string().max(64),
  percent: z.number().min(0).max(100),
  byEntity: z.partialRecord(DataTransferEntityKindSchema, DataTransferEntityProgressSchema),
});
export type DataTransferProgress = z.infer<typeof DataTransferProgressSchema>;

export const DataTransferJobSchema = z.object({
  id: JobId,
  kind: z.enum(["export", "import"]),
  status: DataTransferStatusSchema,
  scopeLabel: z.string(),
  createdAt: When,
  finishedAt: When.nullable(),
  expiresAt: When.nullable(),
  archiveBytes: z.number().int().nullable(),
  fileName: z.string().nullable(),
  incremental: z.boolean(),
  parentJobId: JobId.nullable(),
  progress: DataTransferProgressSchema,
  totals: z.partialRecord(DataTransferOutcomeSchema, z.number().int()),
  canDownload: z.boolean(),
  canRetry: z.boolean(),
  canCancel: z.boolean(),
  canResume: z.boolean(),
  canExtend: z.boolean(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type DataTransferJob = z.infer<typeof DataTransferJobSchema>;

export const DataTransferItemSchema = z.object({
  entity: DataTransferEntityKindSchema,
  sid: Sid,
  label: z.string(),
  outcome: DataTransferOutcomeSchema,
  reason: DataTransferReasonSchema.nullable(),
  fixAction: DataTransferFixActionSchema.nullable(),
  targetId: z.string().nullable(),
});
export type DataTransferItem = z.infer<typeof DataTransferItemSchema>;

export const DataTransferEntityPreviewSchema = z.object({
  total: z.number().int(),
  new: z.number().int(),
  update: z.number().int(),
  unchanged: z.number().int(),
  nameClash: z.number().int(),
  deleted: z.number().int(),
});

export const DataTransferPreviewSchema = z.object({
  job: DataTransferJobSchema,
  manifest: z.object({
    sourceEdition: z.enum(["free", "cloud"]),
    createdAt: When,
    scopeKind: z.enum(["account", "workspaces", "bots"]),
    incremental: z.boolean(),
    appVersion: z.string(),
  }),
  workspaces: z.array(z.object({ sid: Sid, name: z.string() })),
  bots: z.array(z.object({ sid: Sid, name: z.string(), updatedAt: When.nullable() })),
  entities: z.partialRecord(DataTransferEntityKindSchema, DataTransferEntityPreviewSchema),
  planFit: z
    .object({
      bots: z.object({ total: z.number().int(), limit: z.number().int().nullable() }),
      workspaces: z.object({ total: z.number().int(), limit: z.number().int().nullable() }),
    })
    .nullable(),
  memory: z.object({
    archiveHas: z.number().int(),
    destinationConfigured: z.boolean(),
  }),
  warnings: z.array(z.object({ code: z.string(), text: z.string() })),
  invalidRows: z.array(z.object({ file: z.string(), line: z.number().int(), reason: z.string() })),
});
export type DataTransferPreview = z.infer<typeof DataTransferPreviewSchema>;

export const DataTransferOverviewSchema = z.object({
  enabled: z.boolean(),
  edition: z.enum(["free", "cloud"]),
  workspaces: z.array(
    z.object({ id: Id, name: z.string(), role: z.string(), botCount: z.number().int() }),
  ),
  bots: z.array(z.object({ id: Id, workspaceId: Id, name: z.string() })),
  lastExport: DataTransferJobSchema.nullable(),
  running: z.array(DataTransferJobSchema),
  limits: z.object({
    maxUploadBytes: z.number().int(),
    retentionDays: z.number().int(),
    exportsLeftToday: z.number().int(),
    importsLeftToday: z.number().int(),
  }),
  memory: z.object({ configured: z.boolean() }),
  importBlocked: z.object({ reason: DataTransferReasonSchema }).nullable(),
});
export type DataTransferOverview = z.infer<typeof DataTransferOverviewSchema>;

export const dataTransferJobInput = z.object({ jobId: JobId });

export const DataTransferCreateImportInput = z.object({
  fileName: z.string().trim().min(1).max(255),
  bytes: z.number().int().positive().max(DATA_TRANSFER_LIMITS.uploadBytes),
  idempotencyKey: IdempotencyKey,
  parentJobId: JobId.optional(),
});
export const DataTransferCreateImportOutput = z.object({
  job: DataTransferJobSchema,
  uploadUrl: z.string(),
  uploadToken: z.string(),
  expiresAt: When,
});

export const DataTransferItemsInput = z.object({
  jobId: JobId,
  outcome: z.array(DataTransferOutcomeSchema).max(10).optional(),
  entity: DataTransferEntityKindSchema.optional(),
  fixAction: DataTransferFixActionSchema.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export const DataTransferItemsOutput = z.object({
  items: z.array(DataTransferItemSchema),
  nextCursor: z.string().nullable(),
  /** Count per fix, for the "What needs fixing" groups. */
  fixes: z.partialRecord(DataTransferFixActionSchema, z.number().int()),
});

export const DataTransferRetryInput = z.object({
  jobId: JobId,
  only: z.array(DataTransferOutcomeSchema).min(1).max(8).optional(),
  idempotencyKey: IdempotencyKey,
});

export const DataTransferEstimateOutput = z.object({
  counts: z.partialRecord(DataTransferEntityKindSchema, z.number().int()),
  items: z.number().int(),
});

/** Upload and download live outside RPC, so they stream; the RPC hands out short tokens. */
export const DATA_TRANSFER_UPLOAD_PATH = "/api/v1/data-transfer/uploads";
export const DATA_TRANSFER_DOWNLOAD_PATH = "/api/v1/data-transfer/downloads";
export const DATA_TRANSFER_UPLOAD_TOKEN_HEADER = "x-upload-token";
