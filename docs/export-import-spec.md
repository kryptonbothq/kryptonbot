# Settings > Export & import: specification

Status: built on `feat/export-import` (first pass; see "Implementation notes" at the end). Owner request 2026-10-28. Written as generic code shared by the free and cloud editions.
Doc path: `docs/export-import-spec.md`

---

## 0. Summary

People can download their Krypton data as one portable archive and bring it back in, on the same instance or another one. That covers Free self-host to Cloud, Cloud to Free, and Cloud to Cloud. An import shows a preview first, then runs as a background job with live progress and per-item ticks. It finishes with a "what needs fixing" list. A later run can **retry only the failed items** or **catch up** with an incremental archive. Re-importing the same archive is idempotent.

Secrets are never exported by default. Connected memory (Supermemory, Serenity, Honcho, and the built-in managed Supermemory) is exported through its provider API. On import it goes into whatever memory the destination has. If the destination has no semantic memory, everything else still imports and the memory items are parked as "Set up memory, then retry".

### Reuse, do not rebuild

| Need | Existing piece |
|---|---|
| Bot/memory/routine/file/history readers | `apps/api/src/routes/content.ts` `export.bot` internals (`exportHome`, `loadAllMessages`, `exportFile`). Extract them into `packages/core/src/data-transfer/collectors/*` and point `export.bot` at the same collectors. |
| Markdown memory import | `MemoryStore.importMarkdown` (`packages/memory/src/index.ts:144-174`) |
| Semantic memory paging and replay | `memory-browse.ts` list/add (20 per page) and `SemanticMemoryProvider` |
| Zip/gzip reading with bomb guards | `packages/core/src/agent-import/archive.ts` (fflate, ratio/entry/inflated limits). Generalise its limits object and reuse it. |
| Archive storage | `ObjectStorage` (`put` streaming, `get`, `list`, `delete`) |
| Background work | graphile-worker `BackgroundJobPayloads` and `createJobReconciler` (leader-elected sweeps) |
| Idempotency pattern | `AgentImport` `@@unique([spaceId,userId,importKey])` plus `requestDigest` |
| Plan limits | `SpaceLimitError` (and a cloud-only plan-limit error) thrown from the create paths |
| "Needs setup" checklist UI | `apps/web/src/pages/shell/import-status.ts`, `import-setup-card.tsx` |
| Admin audit | the generic audit described in §9 |
| Mail on completion | `apps/api/src/email.ts` provider plus a react-email template next to `packages/auth/src/email.tsx` |
| UI kit | tooltip, stepper, dialog, alert-dialog, sheet, checkbox, switch, badge, skeleton, spinner, sonner, table, collapsible (`packages/ui-web`). Only a `Progress` bar is new. |

New dependencies: **none**. Zip writing uses `fflate` `Zip`/`ZipDeflate`, which streams and is already installed in `packages/core`. Encryption uses WebCrypto/`node:crypto`.

---

## 1. Scope and non-goals

**In scope**
- Whole account (every workspace the user owns or administers).
- Chosen workspaces.
- Chosen bots inside one workspace.
- Full export and incremental export.
- Import into a new or an existing workspace.
- Retry failed items, resume a cancelled or crashed job, and catch up from an incremental archive.

**Never exported** (filtered by the collector registry, which is an allowlist, not a blocklist):
- Billing, plans and payments: any cloud-only billing, plan, payment, server and consent rows.
- `SpaceKey` (wrapped keys), sessions, devices (`UserDevice*`), push tokens, audit logs.
- Provider-bound runtime state: `McpOAuthSession`, Composio/Pipedream `Connection.providerRef` tokens, `MessagingInstallation` credentials.
- Other users' private data in shared workspaces: their private bots, user-scoped memory, DMs.
- Usage records, run logs, computer snapshots/disks (the Computer home **files** are optional; see §3).

**Non-goals (v1)**
- Live two-way sync. Incremental export/import is manual catch-up.
- Importing third-party formats. That is the existing Agent import (OpenClaw/Hermes/document) and stays separate; the wizard links to it.
- Restoring a deleted account. Use the operator backups.

---

## 2. Archive format: `krypton-export` v1

### 2.1 Container

- A single **`.zip`** (deflate, fflate streaming `Zip`), file name `krypton-export-<scope>-<yyyymmdd-hhmm>[-incr].zip`.
- Zip rather than tar.gz: it opens natively on Windows, macOS and phones, and its central directory lets the importer list entries and verify the manifest without inflating everything.

```
manifest.json                     ← always first entry; small, read first
checksums.sha256                  ← "<sha256>  <path>" per entry (excluding itself)
README.txt                        ← human explanation, what's inside, how to import
workspaces.ndjson
bots.ndjson
bot-sections.ndjson
groups.ndjson
threads.ndjson
messages/<threadSid>.ndjson       ← one file per thread, chunked: messages/<sid>.<n>.ndjson if > 32 MB
memory/documents.ndjson           ← built-in memory documents (+ latest revision only; see 3)
memory/semantic.ndjson            ← connected memory entries (provider-agnostic)
routines.ndjson
skills.ndjson                     ← AgentSkill + TaughtSkill + BotCatalogSkill refs
mcp-servers.ndjson                ← config without secrets
capabilities.ndjson
boards.ndjson / tickets.ndjson / ticket-comments.ndjson / scratchpad.ndjson
settings.ndjson                   ← model/voice/role prefs, approval rules, notification prefs, trusted sites(cloud), user prefs
connections.ndjson                ← reference only: provider + toolkit + label ("reconnect needed")
files/<botSid>/<relative path>    ← computer home files (optional), raw bytes
artifacts/<artifactSid>/<name>    ← artifact blobs (optional with files)
secrets.enc                       ← OPTIONAL, only when user opted in (§4)
```

- **NDJSON** has one JSON object per line. It streams in both directions and a corrupt line affects only that item.
- Every line goes through its own zod schema in `packages/contracts/src/data-transfer/*.ts`. Unknown fields are stripped and unknown files are ignored with a warning, so an older importer can read a newer minor version.

### 2.2 Manifest

```ts
// packages/contracts/src/data-transfer/manifest.ts
export const DATA_TRANSFER_FORMAT = "krypton-export" as const;
export const DATA_TRANSFER_SCHEMA_VERSION = 1; // bump on breaking change; importer supports [1..current]

export const DataTransferManifestSchema = z.object({
  format: z.literal(DATA_TRANSFER_FORMAT),
  schemaVersion: z.number().int().min(1),
  minorVersion: z.number().int().min(0),          // additive changes
  exportId: z.string().uuid(),                    // == job id on source
  sourceInstanceId: z.string().uuid(),            // stable per installation (new setting row, generated once)
  sourceEdition: z.enum(["free", "cloud"]),
  appVersion: z.string().max(64),
  createdAt: z.string().datetime(),
  scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("account") }),
    z.object({ kind: z.literal("workspaces"), workspaceSids: z.array(Sid).min(1).max(50) }),
    z.object({ kind: z.literal("bots"), workspaceSid: Sid, botSids: z.array(Sid).min(1).max(200) }),
  ]),
  incremental: z
    .object({ baseExportId: z.string().uuid().nullable(), since: z.string().datetime() })
    .nullable(),
  include: z.object({
    history: z.boolean(), files: z.boolean(), semanticMemory: z.boolean(), secrets: z.boolean(),
  }),
  entities: z.record(EntityKindSchema, z.object({
    count: z.number().int().min(0),
    deleted: z.number().int().min(0).default(0), // tombstones in incremental
    bytes: z.number().int().min(0),
    files: z.array(z.string()).max(10_000),      // archive paths
  })),
  semanticMemory: z.object({
    provider: z.string().max(64).nullable(),     // "supermemory" | "serenity" | "honcho" | a cloud-managed provider | null
    status: z.enum(["exported", "partial", "unavailable", "not_configured"]),
    note: z.string().max(500).optional(),
  }),
  totals: z.object({ items: z.number().int(), bytes: z.number().int() }),
});
```

### 2.3 Stable source IDs (`sid`) and dedupe

- Each row carries `sid`, which is the **source row id** prefixed with the instance: `"<sourceInstanceId>:<id>"`. It also carries `updatedAt` and, in incremental archives, `deleted: true`.
- Cross-references use sids, for example `botSid` on routines, `threadSid` on messages and `workspaceSid` on everything.
- The destination keeps a mapping table (§5.2) from `sid` to local id. That table is what makes re-import idempotent and lets incremental runs update rows in place.
- An archive the destination itself produced re-imports cleanly: the sids match the local ids, so the default policy is a no-op skip.

### 2.4 Integrity

- `checksums.sha256` is computed while streaming. The importer checks every entry it reads; a mismatch fails that entity file with `checksum_mismatch`.
- Encrypted secrets (`secrets.enc`) are authenticated by AES-GCM, so the checksum is a second layer.
- Archives are **not signed**. An imported archive is untrusted input regardless of who made it.

### 2.5 Size limits (constants in `packages/contracts/src/data-transfer/limits.ts`)

| Limit | Value | Reason |
|---|---|---|
| Upload archive size | Cloud 2 GB, Free configurable via `KRYPTON_IMPORT_MAX_BYTES` (default 2 GB) | Tus-free single PUT to the presigned/streaming endpoint |
| Zip entries | 200 000 | Bomb guard |
| Total inflated | 8 GB, with a compressed-to-inflated ratio of at most 200 per entry | Reuses the agent-import archive guard |
| One NDJSON line | 4 MB | Largest realistic message or document |
| One file entry | 512 MB | Matches the computer home cap |
| Path | at most 512 chars and 32 segments, normalised (§9.4) | Traversal guard |
| Exports per user | 1 running, 10 per day | Abuse and cost |
| Imports per user | 1 running per destination workspace, 10 per day | |
| Archive retention | 7 days (configurable, from 1 to 30) | §8 |

### 2.6 Streaming

- **Export:** the worker streams rows (keyset pagination, 500 per page) into fflate `Zip` into `ObjectStorage.put(key, asyncIterable)`. It never holds the full archive in memory. Messages are decrypted per page through the existing content decryption path, the same one `content-export.ts` uses, but scoped to the requesting user's context, not a system context.
- **Import:** the upload is streamed straight to `ObjectStorage` (`data-transfer/imports/<jobId>.zip`). The worker reads the zip central directory, then streams each entry through an inflate step, a line splitter and per-line zod parsing, and writes in batches of 100 per transaction.
- Browser memory stays flat: the client uploads the `File`/`Blob` and downloads through a signed URL. `AccountAccess.tsx` "download everything before deletion" links to this tab.

---

## 3. Entity matrix

Legend: **E** exported, **I** imported, **R** reference only (the destination must reconnect), **—** never.

| Entity (archive file) | Source models | E/I | Notes and remapping | Default conflict policy |
|---|---|---|---|---|
| Workspaces | Space, SpaceSettingOverride | E/I | Name, icon, settings overrides. Members are not imported; the importer becomes the owner. Members are listed in the summary as "invite again". | `merge` into the chosen destination workspace, or `create` new |
| Bots | Bot, BotSection | E/I | name, title, description, instructions, color, avatarSet (cloud column, dropped on free), model prefs, sections. `webhookSecretId` and `spawnKey` are never exported; new ones are generated. | `skip` if mapped and unchanged, `update` if mapped and the source is newer, `duplicate` if unmapped and the name clashes ("Name (imported)") |
| Groups | ChatGroup, ChatGroupMember | E/I | Members are remapped through bot sids; missing bots are dropped with a warning. | same as bots |
| Threads | Thread | E/I | `history` option. Title and participants are remapped. | `skip` if mapped |
| Messages | Message | E/I | Encrypted at rest on the source, decrypted for export, re-encrypted with the destination space key on import. `searchTokens` are rebuilt. Order comes from `createdAt` plus the source sequence. | append-only: `skip` existing sids |
| Built-in memory | MemoryDocument (latest revision content) | E/I | Always included, regardless of plan. Imported through the `MemoryStore` service at the original scope (space/user/bot remapped), not raw inserts. Revisions history: only the latest is exported in v1. Memory paused for retention is still exportable. | `update` if mapped and newer, else `skip`. A conflict on a document both sides edited becomes the `expectedRevision` mismatch path and the result is `conflict` with an "Open both" fix hint. |
| Connected memory | provider entries via `browse.list` | E/I | §6 | `skip` by content hash |
| Routines | Routine | E/I | Crons, timezone, watch config and model are kept. Imported routines are **disabled** unless "Turn routines on after import" is checked (default off), so nothing fires unexpectedly. Webhook/GitHub triggers become `needs_setup` because the secret is new. | `update` if mapped, else create |
| Skills | AgentSkill, TaughtSkill, BotCatalogSkill | E/I | Content and metadata. Cross-workspace skill sharing (cloud) flattens to the destination workspace on free. Catalog skills are imported as a reference and re-installed from the destination catalog; if missing, the result is `skipped: not_in_catalog`. | `skip` if mapped, `duplicate` on a name clash |
| MCP servers | McpServer, BotMcpServer | E/I | URL, transport, name, enabled tools and bot bindings. **No** `secretId` and no OAuth. Imported disabled, with status `needs_setup` ("Add the key / sign in again"). `McpServerSpace` flattens on free. | `skip` if mapped |
| Capabilities | CapabilityInstall | E/I | Same treatment as MCP: config without secret, `needs_setup`. | `skip` if mapped |
| Connections | Connection, MessagingInstallation, MessagingIdentity | **R** | Exported as `{provider, toolkit, label, botSids}` only. The summary shows "Reconnect Gmail for Bot X" with a deep link to integrations. | n/a |
| Model and voice prefs | Space/UserModelPreference, RoleChoice, VoicePreference | E/I | Preferences only. A model that is unknown on the destination becomes `needs_key` (reuses the agent-import model status). | `overwrite` off by default, so the destination keeps its own unless the user chooses otherwise |
| Credentials | UserModelCredential, UserVoiceCredential, Secret, BotSecret, AgentSecret, VaultCredential | — / opt-in §4 | Not exported by default. Each is listed in the summary as "re-enter key for OpenAI". | n/a |
| Boards / tickets / comments / scratchpad | Board, Ticket, TicketComment, ScratchpadItem | E/I | Assignees are remapped to the importer when the source user is unknown. | `skip` if mapped |
| Approvals and preferences | ActionApprovalRule, UserActionApprovalRule, autoReview, NotificationPreference, trusted link sites (cloud), User.timezone/avatarStyle | E/I | Trusted link sites are dropped on free with a note. | do not overwrite by default |
| Computer home files | AgentHome via `AgentHomeStore.exportHome/writeFile` | E/I optional | Hidden files are skipped (as today), as are symlinks and anything over 512 MB. If the destination bot has no computer yet, files are staged and written when the computer first starts; the item stays `pending_computer` until then. | `skip` same path and same sha, otherwise `overwrite`/`keep both` ("file (imported).ext"), default `keep both` |
| Artifacts | Artifact plus ObjectStorage blob | E/I optional (with files) | New storage key; thread link remapped. | `skip` if mapped |
| Cloud-only rows | billing, plan and server rows | — | — | — |

**Shared workspaces:** only rows the requester can already read through normal RPC authorization are exported. The collectors call the same service-layer queries with the user's context, never a system context. The other members' user-scoped data is excluded.

---

## 4. Secrets (opt-in, encrypted)

- The default is off. The summary of every export and import lists the secrets that were **not** included and need re-entry.
- To opt in, the user checks "Include my keys and passwords (encrypted)". A warning dialog follows:
  > "Anyone with this file **and** the passphrase can use these keys. Store them separately. We can't recover a lost passphrase."
- The user types the passphrase twice. Rules: at least 12 characters, a zxcvbn-style strength meter that uses no library (length and character classes), and a check against the account password is not possible, so it is not done.
- **Crypto:**
  - Client side, in the browser via WebCrypto: PBKDF2-SHA256 with 600k iterations and a 16-byte salt derives a 256-bit key.
  - The key encrypts with AES-256-GCM and a 12-byte IV.
  - The server never receives the passphrase.
  - Flow:
    1. The export job writes the archive without secrets, and the server builds a **one-time secrets payload**: decrypted secrets for the user's own credentials only. It is reachable by a single authenticated `dataTransfer.secretsPayload` call. That call needs a fresh-session check (the existing step-up/identity code if present; otherwise a password or sign-in-code re-auth) and expires 10 minutes after the job completes.
    2. The browser encrypts it and offers `krypton-secrets-<date>.enc` as a **separate download**.

    Keeping the encrypted secrets out of the main zip means an archive that leaks still holds no secrets.
  - Format of `.enc`: `{"format":"krypton-secrets","v":1,"kdf":"PBKDF2-SHA256","iter":600000,"salt":b64,"iv":b64,"ct":b64}`.
- **On import:** the wizard's Options step has "Add secrets file (optional)". The browser decrypts locally with the passphrase and sends the plaintext credentials over TLS to `dataTransfer.importSecrets`. That endpoint writes them through the normal `vault`/`models`/`botSecrets` services, the same path as typing them in. A wrong passphrase means GCM authentication fails, shown as "Passphrase doesn't match this file", with nothing sent.
- **Audit:** `data_transfer.secrets_exported` and `data_transfer.secrets_imported` (count only, never names or values).

---

## 5. Data model (Prisma; generic, both editions)

```prisma
model DataTransferJob {
  id              String   @id @default(uuid())
  kind            DataTransferKind          // export | import
  status          DataTransferStatus        // queued | validating | awaiting_confirm | running | cancelling | cancelled | completed | completed_with_issues | failed | expired
  userId          String
  organizationId  String?                    // cloud: org; free: null
  spaceId         String?                    // destination workspace for import (null = create new), or single-workspace export
  scope           Json                       // manifest scope
  options         Json                       // include flags, conflict policies, routinesOn, etc.
  incremental     Json?                      // { baseJobId, since }
  parentJobId     String?                    // retry/resume chain
  sourceInstanceId String?                   // import: from manifest
  archiveKey      String?                    // ObjectStorage key
  archiveBytes    BigInt?
  archiveSha256   String?
  manifest        Json?                      // import: validated manifest; export: final manifest
  preview         Json?                      // import: counts + conflicts + plan-fit (§7.2)
  progress        Json     @default("{}")    // { phase, done, total, byEntity: { bots: {done,total,failed,skipped} … } }
  totals          Json     @default("{}")    // final counts per outcome
  error           Json?                      // { code, message } job-level failure
  idempotencyKey  String
  cancelRequested Boolean  @default(false)
  heartbeatAt     DateTime?
  startedAt       DateTime?
  finishedAt      DateTime?
  expiresAt       DateTime?                  // archive auto-delete
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  items           DataTransferItem[]

  @@unique([userId, idempotencyKey])
  @@index([userId, createdAt(sort: Desc)])
  @@index([status, heartbeatAt])
  @@index([expiresAt])
  @@map("data_transfer_jobs")
}

model DataTransferItem {
  id          String   @id @default(uuid())
  jobId       String
  entity      String                       // EntityKind
  sid         String                       // source stable id
  label       String                       // human name, truncated 200 (no content)
  outcome     DataTransferOutcome          // pending | created | updated | skipped | duplicated | failed | needs_setup | over_plan_limit | pending_computer
  reason      String?                      // machine code (§10)
  detail      String?                      // human reason, ≤ 500, no secrets/content
  fixAction   String?                      // FixAction code (§10)
  targetId    String?                      // local id
  attempts    Int      @default(0)
  updatedAt   DateTime @updatedAt
  job         DataTransferJob @relation(fields: [jobId], references: [id], onDelete: Cascade)

  @@unique([jobId, entity, sid])
  @@index([jobId, outcome])
  @@map("data_transfer_items")
}

model DataTransferMapping {               // §2.3 idempotency across jobs
  spaceId     String
  entity      String
  sid         String
  targetId    String
  sourceUpdatedAt DateTime?
  contentHash String?                    // semantic memory, files
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@id([spaceId, entity, sid])
  @@index([spaceId, entity, targetId])
  @@map("data_transfer_mappings")
}

model DataTransferInstance {            // singleton: sourceInstanceId
  id         String @id @default("default")
  instanceId String @default(uuid())
  @@map("data_transfer_instance")
}
```

- **Items** are written only for import jobs, and for export failures; export successes are just counters, to save rows.
- **RLS:** `data_transfer_jobs` and `data_transfer_items` use row-level security by `userId` (same pattern as existing user tables). `data_transfer_mappings` uses space RLS. The worker uses the job owner's context.
- **Retention:** items are cascade-deleted with the job. The job row is kept for 90 days for the history list, then pruned by the sweep. Mappings are kept until the space is deleted, because they power incremental sync.
- **Migration:** `packages/db/prisma/migrations/<ts>_data_transfer`. It is generic, in both repos, with no `Krypton` prefix.

### 5.1 State machine

```
export: queued → running → completed | completed_with_issues | failed | cancelled ; completed → expired (archive deleted)
import: queued(upload done) → validating → awaiting_confirm(preview ready) → running → completed | completed_with_issues | failed | cancelled
        any running → cancelling → cancelled
        awaiting_confirm untouched 24h → expired (archive deleted)
```

### 5.2 Worker

- **New jobs** in `BackgroundJobPayloads`:
  - `"data_transfer.export": { jobId: string }`
  - `"data_transfer.validate": { jobId: string }`
  - `"data_transfer.import": { jobId: string }`
  - `"data_transfer.notify": { jobId: string }`
- **Chunked and checkpointed:** each entity is processed in its dependency order (§7.4), 100 items per transaction. After each batch the worker updates `progress`, sets `heartbeatAt`, and checks `cancelRequested`.
  - Items are upserted by `(jobId, entity, sid)`, so re-running the same job continues where it left off. That is "resume".
  - Graphile `maxAttempts: 3` with backoff. After a crash the reconciler (below) re-enqueues, and processing is idempotent because already-done items are skipped.
- **Reconciler sweep** (`createJobReconciler`, every 5 minutes, leader-elected):
  - re-enqueue `running` jobs with `heartbeatAt` older than 10 minutes, up to 3 times, then `failed: worker_lost`;
  - expire archives past `expiresAt` (`ObjectStorage.delete`, status `expired`);
  - delete orphan `data-transfer/` keys older than 2 days that have no job;
  - prune job rows older than 90 days.
- **Dependency down** (DB, object storage, memory provider): the batch is retried with backoff. Memory-provider outages fail **only** the semantic items (`provider_unavailable`, fix hint "Retry failed later"), never the whole job.

---

## 6. Connected (semantic) memory

### 6.1 Export

- If the space has a `SpaceMemoryConfig`, or a cloud built-in managed memory is on, the collector pages through `browse.list` for each target: space, each exported bot, and the user.
- It writes provider-agnostic lines:

```ts
SemanticMemoryLine = { sid, target: { kind: "space"|"bot"|"user", botSid?: Sid }, content: string(≤ 16k), createdAt?, metadata?: Record<string,string|number|boolean> (≤ 20 keys), contentHash }
```

- `sid` is `provider:<entryId>` when the provider gives stable ids; otherwise it is the content hash.
- **Throttling:** at most 4 requests per second per job (provider-friendly) and a 100k-entry cap per export. Past the cap the manifest status is `partial`, with the note "Exported first 100,000 memories".
- **Provider error or timeout** (30 s per page, 3 retries): status `partial` or `unavailable` with a note. The export still completes as `completed_with_issues`.
- **Providers without `browse`:** status `unavailable`, with the note "This memory service doesn't allow export — your memories stay in your <provider> account."

### 6.2 Import

- **Destination has semantic memory** (any provider, or managed): replay through `browse.add` for the remapped target at 4 per second. Dedupe by `contentHash` in `DataTransferMapping`, so re-imports and retries never duplicate.
- **Destination has none:** semantic items get `outcome: needs_setup`, reason `memory_not_configured`, fix `setup_memory`. Everything else imports normally.
  - The summary card reads "1,240 memories waiting — Set up memory, then Retry". The button opens `?settings=memory`.
  - When the user returns, the wizard shows "Memory is ready — Import 1,240 waiting memories".
  - That button is `dataTransfer.retry({ jobId, only: ["needs_setup","failed"] })`, which reads the stored archive. If the archive has expired, the button changes to "Upload the archive again to finish" and passes `parentJobId` so the mappings still dedupe.
- **Optional fallback toggle**, shown only when no provider is set: "Save memories into built-in memory instead". It writes one MemoryDocument per target, titled "Imported memories (<provider>)", appending entries as bullet lines and capped at 1 MB per document with overflow into "(part 2)". The default is off, because built-in memory is curated and the owner may prefer to set up Supermemory.
- **Free edition destination:** no managed memory exists, so the same paths apply with the self-host's configured provider or none.

---

## 7. Import pipeline

### 7.1 Upload

1. `dataTransfer.createImport({ fileName, bytes, idempotencyKey, destination })` returns `{ jobId, uploadUrl, uploadToken, expiresAt }`. `uploadUrl` is an API route (`PUT /api/data-transfer/uploads/:jobId`) that streams the body to `ObjectStorage`. It carries a single-use, 15-minute HMAC token bound to `(jobId, userId, bytes)` and enforces `Content-Length` up to the limit, plus a streaming byte counter that stops at the declared size.
2. On upload completion the job moves to `queued` and the server enqueues `data_transfer.validate`.

### 7.2 Validate and preview (`data_transfer.validate`)

1. Open the zip with the generalised archive guard: magic bytes, entry count, ratio, inflated cap, path normalisation (§9.4).
2. Parse `manifest.json`:
   - unknown `format` → `invalid_archive`;
   - `schemaVersion` newer than supported → `unsupported_version` ("Update Krypton to import this file");
   - an older version runs its migration functions in `packages/core/src/data-transfer/migrate/v<N>.ts`.
3. Verify checksums for every entry, streamed.
4. Stream-parse each NDJSON file (zod per line) and count. Invalid lines are counted as `invalid_row` with line numbers; up to 100 are listed.
5. Compute against the destination:
   - per entity: new / will update / unchanged (skip) / name clash;
   - plan fit (§7.3);
   - memory availability;
   - cross-edition drops (cloud-only fields on a free destination);
   - incremental base check: if `incremental.baseExportId` was never imported here (no mappings for that source), warn "This is a catch-up file. Import the full export first for complete results". The user may continue.
6. Save `preview` and set status `awaiting_confirm`. Nothing is written to user tables before confirmation.

### 7.3 Plan limits

- Generic interface `DataTransferCapacity` (`packages/adapter-kit`). It reports remaining `{ workspaces, bots, computers, routines? }` for a user/space.
  - Free edition implementation: unlimited.
  - Cloud implementation: a cloud-only hook that reads the plan's workspace and bot limits.
- **Preview** shows e.g. "Your plan fits 25 bots — this file has 31. 6 will be skipped". The user picks which 25 with a checkbox list; the default is most recently updated first.
- **Run:** create calls still go through the normal services. A plan-limit error at runtime (a race with another tab) becomes `over_plan_limit`, fix `upgrade_or_remove`, and the job continues. Children of a skipped bot (its routines, threads, memory, files) become `skipped` with reason `parent_skipped`. Retrying after an upgrade picks them all up.
- **Computers:** an import never creates or starts a computer. Files for bots with no computer become `pending_computer` (§3).
- **Paused or unpaid accounts** (the capacity hook reports the account as restricted): import is blocked with `account_restricted` and the hint "Settle billing to import". Export stays **allowed**, because people must always be able to take their data.

### 7.4 Run (`data_transfer.import`)

- **Order:** workspaces → settings/prefs → skills → MCP/capabilities → bots → bot-sections → groups → routines → boards/tickets → threads → messages → built-in memory → semantic memory → files/artifacts → connections (reference rows only) → secrets (only if a secrets file was provided).
- **Per item:**
  1. Look up the mapping.
  2. Apply the conflict policy.
  3. Call the **service-layer function** (the same authorization and validation as the RPC, never raw Prisma for business rows).
  4. Upsert the mapping.
  5. Write the item outcome.
- **Conflict policies** (per entity, chosen in the Options step; defaults are in §3):
  - `skip`: keep the destination.
  - `update`: overwrite mapped rows with the source if the source `updatedAt` is newer. Mapped and older means `skipped: destination_newer`.
  - `duplicate`: always create new, with a " (imported)" suffix on name clashes and new mappings under a fresh sid namespace.

  Unmapped plus name clash follows the `onNameClash` option (default `duplicate`; `merge_by_name` is available for skills/MCP/routines only).
- **Incremental archive:** rows marked `deleted: true` are **not** deleted by default. They are listed as "Removed on the source (n)" with a "Remove these here too" checkbox, default off. Deletes are soft wherever the model supports archival (bots → archived).
- **Concurrency:**
  - one running import per destination space, enforced with `pg_advisory_xact_lock(hash(spaceId))` at start; a second gets `conflict: import_running`;
  - one export per user;
  - exports and imports may run at the same time; the export uses a consistent snapshot per page and `updatedAt` cursoring tolerates edits.

### 7.5 Retry, resume, catch-up

| Action | What it does |
|---|---|
| **Resume** | Automatic after a crash. Manual "Resume" on a `cancelled` job re-enqueues the same job and skips done items. |
| **Retry failed** | `dataTransfer.retry({ jobId, only })` creates a child job (`parentJobId`) on the same archive and processes only items whose outcome is in `only` (default `failed`, `needs_setup`, `over_plan_limit`, `pending_computer`). |
| **Catch-up export** | "Export changes since last export" sets `incremental.since = lastCompletedExport.startedAt` (same scope), or a picked date. Collectors filter `updatedAt > since` and emit tombstones from soft-deleted and archived rows. Hard-deleted rows cannot be tombstoned; README.txt says so. |
| **Catch-up import** | A normal import of an incremental archive. Mappings make it update in place. |

---

## 8. Export pipeline

1. `dataTransfer.createExport` validates the scope against what the user can read, then the idempotency key, the rate limit and the "one running" rule. It then enqueues `data_transfer.export`.
2. The worker:
   1. resolves the scope;
   2. estimates counts (fast `count(*)`), sets `progress.total` and streams the collectors in order;
   3. writes `checksums.sha256`, `README.txt` and `manifest.json`;
   4. stores the archive at `data-transfer/exports/<userId>/<jobId>.zip` and sets `expiresAt = now + 7 days`.

   `manifest.json` must be the **first** entry, so it is buffered: counts are only known at the end. Fix: build the archive with a placeholder-free approach where the worker writes the entity entries to temporary storage keys first, then assembles the final zip with the manifest first by stream-copying them. The compressed entries are reused byte-for-byte; fflate supports raw pass-through via `ZipPassThrough` of the pre-deflated data. `// ponytail: two-pass assembly; single pass with a trailing manifest is the upgrade if storage I/O hurts`
3. **Download:** `dataTransfer.downloadUrl({ jobId })` returns a signed URL.
   - Cloud: an HMAC token for `GET /api/data-transfer/downloads/:jobId?token=` with a 15-minute expiry, bound to `userId`, re-checked against the session cookie when present. It sends `Content-Disposition: attachment` and `Cache-Control: no-store`.
   - Free: same route.
   - Each issue is audited (`data_transfer.download`).
4. **Failures:** collector errors on a single row (e.g. a file that can't be read) are logged as export items with `failed` and the export still completes as `completed_with_issues`. Fatal errors (storage down after retries) mean `failed` and the partial objects are deleted.
5. **Expiry:** the sweep deletes the archive at `expiresAt`. The user can "Keep 7 more days" once (extends to at most 30 days from creation).

---

## 9. Security

1. **Auth:**
   - Every RPC needs a session (the existing oRPC auth middleware).
   - Export of account or workspaces requires the user to be owner or admin of each workspace. A plain member can export **only their own bots** in that workspace, with scope `bots`.
   - Import into an existing workspace requires owner or admin. Import as a new workspace is allowed for any user whose plan allows another workspace.
   - Jobs are visible only to their creator. Org admins don't see others' jobs in v1.
2. **CSRF:** same-origin check on the upload and download routes (`sameOrigin` pattern; a generic copy goes in the free edition). oRPC calls already use the existing CSRF pattern. Downloads use GET with a token; uploads use PUT with a token and are same-origin only.
3. **Rate limits** (existing `rateLimiter`):
   - create: 10 per day and 3 per minute per user;
   - downloadUrl: 30 per hour;
   - status polling: unlimited but cheap (indexed by id), with a 2-second client interval backing off to 10 seconds;
   - secretsPayload and importSecrets: 5 per hour.
4. **Untrusted archive handling:**
   - zip magic check; reject encrypted zip entries and zip64 tricks beyond the limits;
   - entry count, per-entry ratio and total inflated caps are enforced while streaming (the counter aborts the inflate);
   - **path normalisation:** reject absolute paths, `..`, drive letters, backslashes, NUL, control characters, Windows reserved names, symlink entries (external attributes), and duplicates after NFC normalisation and case folding;
   - files are only ever written through `AgentHomeStore.writeFile(botHome, relativePath)`, which re-validates;
   - every line is parsed with zod; unknown keys are stripped; strings are length-capped; no HTML is rendered from import data (UI shows text only);
   - no code runs on import: skills and MCP configs are data, MCP servers are imported **disabled** and routines **off** by default;
   - **malware:** files are stored as-is, never executed by the server. If ClamAV is configured (`KRYPTON_CLAMAV_HOST`, optional), files go through it and infected ones are skipped with `malware_detected`. Without it, the summary notes that files were not scanned. `// ponytail: optional AV hook; no bundled scanner`
5. **Data minimisation:**
   - item `label` holds names only, never message or memory content;
   - logs carry ids and counts only;
   - archives at rest are protected by storage encryption where the backend supports it. The archive itself is not encrypted, because it holds no secrets by default.
6. **Audit:** generic `AuditEvent` writes to the existing audit/log path; an edition may route it elsewhere through a hook. Events:
   - `data_transfer.export.created|completed|downloaded|expired`
   - `data_transfer.import.created|confirmed|completed|cancelled`
   - `data_transfer.secrets_*`

   Each carries userId, jobId, scope kind and counts.
7. **Registration:** nothing here creates accounts or touches sign-up. Importing requires an existing signed-in account, so it cannot open sign-ups.

---

## 10. Reasons and fix actions (shown in UI)

`reason` codes, each with i18n text and an optional `fixAction`:

| reason | Human text | fixAction |
|---|---|---|
| `memory_not_configured` | "Your connected memory isn't set up here." | `setup_memory` (opens `?settings=memory`) |
| `provider_unavailable` | "The memory service didn't respond." | `retry_later` |
| `over_plan_limit` | "Your plan's limit is reached." | `upgrade_or_remove` (opens billing / bots) |
| `parent_skipped` | "Skipped because its bot wasn't imported." | `retry_after_parent` |
| `needs_key` | "Add the API key for this model or tool." | `open_providers` / `open_mcp` |
| `reconnect_required` | "Sign in to <provider> again." | `open_integrations` |
| `pending_computer` | "Will copy when this bot's computer starts." | `start_computer` |
| `invalid_row` | "This entry in the file is damaged." | none (re-export) |
| `checksum_mismatch` | "Part of the file is corrupted." | `reupload` |
| `destination_newer` | "Kept your newer version here." | none |
| `name_conflict` | "Imported as '<name> (imported)'." | none |
| `not_in_catalog` | "This skill isn't available in this edition." | none |
| `cloud_only` | "Not available in the free edition." | none |
| `malware_detected` | "File blocked by the virus scan." | none |
| `file_too_large` | "File is larger than 512 MB." | none |
| `account_restricted` | "Billing needs attention before importing." | `open_billing` |
| `internal` | "Something went wrong. Retry." | `retry` |

---

## 11. API (oRPC, `packages/contracts/src/rpc.ts` → `dataTransfer.*`)

All inputs and outputs are zod. Errors are oRPC errors with `code` plus `data.reason`.

```ts
const JobId = z.string().uuid();
const EntityKindSchema = z.enum(["workspaces","bots","botSections","groups","threads","messages","memoryDocuments","semanticMemory","routines","skills","mcpServers","capabilities","boards","tickets","ticketComments","scratchpad","settings","connections","files","artifacts","secrets"]);
const ConflictPolicy = z.enum(["skip","update","duplicate"]);
const Outcome = z.enum(["pending","created","updated","skipped","duplicated","failed","needs_setup","over_plan_limit","pending_computer"]);

const ExportOptions = z.object({
  scope: DataTransferManifestSchema.shape.scope,          // with real ids, not sids, on input
  include: z.object({ history: z.boolean().default(true), files: z.boolean().default(false),
                      semanticMemory: z.boolean().default(true), secrets: z.boolean().default(false) }),
  incremental: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("full") }),
    z.object({ mode: z.literal("sinceLast") }),
    z.object({ mode: z.literal("sinceDate"), since: z.string().datetime() }),
  ]).default({ mode: "full" }),
  idempotencyKey: z.string().min(8).max(64),
});

const ImportOptions = z.object({
  destination: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("newWorkspace"), name: z.string().trim().min(1).max(80).optional() }),
    z.object({ kind: z.literal("existingWorkspace"), spaceId: Id }),
  ]),
  policies: z.record(EntityKindSchema, ConflictPolicy).default({}),
  onNameClash: z.enum(["duplicate","merge_by_name"]).default("duplicate"),
  selectedBotSids: z.array(Sid).max(200).optional(),      // plan-fit pick; omitted = all that fit
  include: z.object({ history: z.boolean(), files: z.boolean(), semanticMemory: z.boolean() }).partial().default({}),
  semanticFallbackToBuiltIn: z.boolean().default(false),
  routinesOn: z.boolean().default(false),
  applyDeletions: z.boolean().default(false),
});

const JobSummary = z.object({
  id: JobId, kind: z.enum(["export","import"]), status: DataTransferStatusSchema,
  scopeLabel: z.string(), createdAt: z.string().datetime(), finishedAt: z.string().datetime().nullable(),
  expiresAt: z.string().datetime().nullable(), archiveBytes: z.number().int().nullable(),
  incremental: z.boolean(), parentJobId: JobId.nullable(),
  progress: z.object({ phase: z.string(), percent: z.number().min(0).max(100),
    byEntity: z.record(EntityKindSchema, z.object({ total: z.number(), done: z.number(), failed: z.number(), skipped: z.number(), needsSetup: z.number() })) }),
  totals: z.record(Outcome, z.number()).partial(),
  canDownload: z.boolean(), canRetry: z.boolean(), canCancel: z.boolean(), canResume: z.boolean(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
});
```

| Procedure | Input | Output | Errors |
|---|---|---|---|
| `dataTransfer.overview` | — | `{ lastExport: JobSummary\|null, running: JobSummary[], scopes: { workspaces: {id,name,role,botCount}[] }, limits: { maxUploadBytes, retentionDays, exportsLeftToday, importsLeftToday }, memory: { configured: boolean, provider: string\|null }, edition }` | `UNAUTHORIZED` |
| `dataTransfer.estimate` | `ExportOptions` without key | `{ counts: Record<EntityKind,number>, approxBytes }` | `FORBIDDEN` scope, `NOT_FOUND`, `BAD_REQUEST` |
| `dataTransfer.createExport` | `ExportOptions` | `JobSummary` | `FORBIDDEN`, `CONFLICT export_running`, `TOO_MANY_REQUESTS`, `BAD_REQUEST no_previous_export` (sinceLast with none) |
| `dataTransfer.createImport` | `{ fileName: z.string().max(255), bytes: z.number().int().positive(), idempotencyKey, parentJobId?: JobId }` | `{ job: JobSummary, uploadUrl: string, uploadToken: string, expiresAt }` | `PAYLOAD_TOO_LARGE`, `TOO_MANY_REQUESTS`, `FORBIDDEN account_restricted` |
| `PUT /api/data-transfer/uploads/:jobId` | raw body, header `X-Upload-Token` | `204` | `401/403` token, `409` already uploaded, `413` size, `400` length mismatch |
| `dataTransfer.preview` | `{ jobId }` | `{ job, manifest: {sourceEdition, createdAt, scope, incremental, appVersion}, entities: Record<EntityKind,{ total, new, update, unchanged, nameClash, dropped }>, planFit: { bots:{fits,total,limit}, workspaces:{…} } \| null, memory: { archiveHas: number, destinationConfigured: boolean, provider: string\|null }, warnings: { code, text }[], invalidRows: { file, line, reason }[] }` | `NOT_FOUND`, `CONFLICT not_ready` (still validating), `FAILED_PRECONDITION invalid_archive/unsupported_version/checksum_mismatch` (job status failed with reason) |
| `dataTransfer.confirmImport` | `{ jobId } & ImportOptions` | `JobSummary` | `CONFLICT import_running`, `CONFLICT already_confirmed`, `FORBIDDEN` (not admin of space), `NOT_FOUND`, `BAD_REQUEST` (selectedBotSids not in archive / exceeds plan) |
| `dataTransfer.get` | `{ jobId }` | `JobSummary` | `NOT_FOUND` (also for others' jobs) |
| `dataTransfer.items` | `{ jobId, outcome?: Outcome[], entity?: EntityKind, cursor?: string, limit: 1..100 = 50 }` | `{ items: {entity,sid,label,outcome,reason,detail,fixAction,targetId}[], nextCursor }` | `NOT_FOUND` |
| `dataTransfer.list` | `{ cursor?, limit: 1..50 = 20 }` | `{ jobs: JobSummary[], nextCursor }` | — |
| `dataTransfer.cancel` | `{ jobId }` | `JobSummary` | `NOT_FOUND`, `CONFLICT not_cancellable` |
| `dataTransfer.resume` | `{ jobId }` | `JobSummary` | `CONFLICT not_resumable`, `GONE archive_expired` |
| `dataTransfer.retry` | `{ jobId, only?: Outcome[] (default failed/needs_setup/over_plan_limit/pending_computer), idempotencyKey }` | `JobSummary` (child) | `GONE archive_expired`, `CONFLICT import_running`, `BAD_REQUEST nothing_to_retry` |
| `dataTransfer.downloadUrl` | `{ jobId }` | `{ url, expiresAt }` | `NOT_FOUND`, `GONE expired`, `CONFLICT not_ready` |
| `GET /api/data-transfer/downloads/:jobId?token=` | — | zip stream | `401/403/404/410` |
| `dataTransfer.extend` | `{ jobId }` | `JobSummary` | `CONFLICT already_extended`, `GONE` |
| `dataTransfer.delete` | `{ jobId }` | `{ ok: true }` (archive deleted now, row kept as `expired`) | `CONFLICT running` |
| `dataTransfer.secretsPayload` | `{ jobId }` (fresh-auth required) | `{ items: { kind, name, scope, value }[] }`, one time only | `FORBIDDEN reauth_required`, `GONE`, `CONFLICT already_fetched` |
| `dataTransfer.importSecrets` | `{ jobId, items: z.array(SecretItem).max(500) }` | `{ created, updated, failed: {name, reason}[] }` | `BAD_REQUEST`, `FORBIDDEN` |

- `export.bot` stays for compatibility. Internally it reuses the new collectors and still returns ExportManifest v1.
- New `memory.importMarkdown` is not exposed as its own RPC; the import job calls `MemoryStore.importMarkdown` directly. Expose it only if a UI needs it.

---

## 12. Notifications

- **Finish notification** fires when a job ends after running longer than 60 seconds or holding more than 1,000 items, or whenever it fails. It goes through:
  - an in-app toast and notification, using the existing notification path and `NotificationPreference`;
  - push, if registered;
  - email through `apps/api/src/email.ts` with a new transactional react-email template, `data-transfer-finished` (no unsubscribe; transactional), with subject "Your Krypton export is ready" / "Import finished — 3 items need attention".
- The email body shows counts only, and a link to `/app?settings=data&job=<id>`. **The download link is never in the email**: it needs a session.
- Locale follows the existing transactional-email locale, English by default.
- Expiry reminder: none (YAGNI). The history list shows "Deletes in 2 days".

---

## 13. UX: Settings > Export & import

### 13.1 Placement

- `SETTINGS_SECTIONS` gets `"data"` immediately **before `"usage"`**, with a fork-hook comment, in `shell-overlay.ts` and `SettingsOverlay.tsx`.
- Label "Export & import", icon `ArrowDownUp`. It is present in both editions, with no cloud-only strings.
- Deep links: `?settings=data`, `?settings=data&job=<id>` (opens job detail), `?settings=data&import=1` (opens the wizard).

### 13.2 Layout (compact, mobile-first)

```
[Heading] Export & import                         (i) "Move your bots between Krypton Free and Krypton Cloud, or keep a backup."
┌ Export card ────────────────────────┐  ┌ Import card ─────────────────────────┐
│ Download a copy of your data.       │  │ Bring data from another Krypton.     │
│ What: (•) Everything ( ) Workspaces │  │ [ Drop .zip here or Choose file ]    │
│       ( ) Bots   [picker ▾]         │  │ Works with Free ↔ Cloud exports.  (i)│
│ ☑ Chat history (i) ☐ Computer files(i)│ │ Have a secrets file? Add it later.   │
│ ☑ Connected memory (i)              │  │ Importing from OpenClaw/Hermes? →    │
│ ☐ Keys & passwords (encrypted) (i)  │  └──────────────────────────────────────┘
│ ~ 1,284 items · ~42 MB              │
│ [Export everything]  ▸ Only changes since 21 Oct  │
└─────────────────────────────────────┘
History
 ✓ Export · Everything · 28 Oct 21:10 · 42 MB · deletes in 7 days  [Download] [⋯]
 ⚠ Import · Workspace "Sales" · 3 need attention                  [Fix & retry] [⋯]
```

- **Desktop** (`md+`): two cards side by side. **Mobile:** stacked, export first. Every control has a target of at least 44 px.
- **Tooltips** (`Tooltip`, also reachable by keyboard focus and as tap-to-open popovers on touch) on every (i). Example copy:
  - Chat history: "All messages in your bots' chats. Can be large."
  - Computer files: "Files in each bot's computer home folder, up to 512 MB each."
  - Connected memory: "Memories saved in Supermemory or your other memory service. Built-in memory is always included."
  - Keys & passwords: "Off by default. If on, you'll set a passphrase and get a separate encrypted file."
  - Only changes: "A small file with what changed since your last export. Import it after the full export to catch up."
- **Instructions:** a collapsible "How it works" block with 3 numbered steps per direction:
  - Free → Cloud: Export in Free → Sign in to Cloud → Import here.
  - Cloud → Free: the reverse, plus "Cloud-only items like billing aren't included".

### 13.3 Export flow

1. The user picks options, sees a live estimate (`dataTransfer.estimate`, debounced 400 ms, skeleton while loading) and clicks Export.
2. The card turns into progress: a phase label ("Collecting chats… 640 of 1,284"), a `Progress` bar with `aria-valuenow`, and Cancel.
3. On completion, a "Download (42 MB)" primary button and a toast. If secrets were opted in, a passphrase dialog follows, then "Download secrets file".
4. If the user leaves the page, the job continues and the finish notification fires.

### 13.4 Import wizard (Sheet on mobile, Dialog on desktop; `Stepper` header)

1. **Upload:**
   - drag-drop or file picker (`accept=".zip"`);
   - client-side check of size and magic bytes;
   - an upload progress bar via `XMLHttpRequest.upload.onprogress`;
   - "Checking file…" spinner while validating, with polling.

   Errors are inline with a "Choose another file" button: not a Krypton export / newer version ("Update Krypton") / too large / corrupted.
2. **Review:**
   - Source line: "From Krypton Free · exported 26 Oct · Everything". An incremental archive gets a badge "Catch-up file".
   - A table of entities with New / Update / Unchanged / Clash counts (on mobile it collapses to rows with badges).
   - A plan-fit alert with a bot picker if over the limit.
   - A memory alert if the destination has no memory: "1,240 memories will wait until you set up memory. [Set up now] or continue".
   - Cross-edition notes ("Trusted sites aren't available in Free").
   - Invalid rows in a collapsible.
3. **Options:**
   - Destination: new workspace (name) or existing (select; only admin workspaces are listed).
   - "If something already exists": a per-entity select (Skip / Update if newer / Keep both) in a collapsible "Advanced". The visible defaults read "Recommended".
   - "Turn routines on after import" (off), "Remove items deleted on the source" (incremental only, off).
   - Optional secrets file and passphrase. It is decrypted locally; a wrong passphrase shows inline.
4. **Import:**
   - A live checklist in entity order, each row showing ✓ done / spinner running / ! issues / ○ waiting, with "37 of 120" and its own mini bar.
   - An overall % at the top (`aria-live="polite"` announcing every 10% and phase changes).
   - "You can close this — we'll notify you when it's done."
   - Cancel with a confirmation ("Items already imported stay. You can resume later").
5. **Summary:**
   - Success state: "Imported 1,180 items" with a breakdown by outcome.
   - A "What needs fixing" list grouped by `fixAction`, each group with its count and **one** action button, for example:
     - "Add API keys (4)" → providers
     - "Reconnect apps (2)"
     - "Set up memory, then retry (1,240)"
     - "Upgrade or remove bots (6)"

     Each group expands to item names, paginated with `dataTransfer.items`.
   - Primary button **Retry failed** (disabled with a tooltip until something is retryable) and secondary "Open workspace".

### 13.5 States

- **Loading:** skeleton cards and history rows.
- **Empty history:** an illustration-free line, "No exports or imports yet. Your first export takes about a minute."
- **Error:** inline alert with the human reason and a retry button. Network loss during polling shows "Reconnecting…" and keeps the last progress.
- **Expired archive:** the row reads "File deleted after 7 days". Download is replaced by "Export again".
- **Free edition:** identical UI. Plan-fit never shows; the retention days come from env.
- **Restricted account (cloud):** the Import card is disabled with a reason and a billing link. Export works.

### 13.6 Accessibility and i18n

- All copy goes through Lingui `t`/`Trans`, with the new strings extracted into the 14 web locales (English source; untranslated strings fall back).
- The stepper uses `aria-current="step"`; focus moves to each step heading. The drop zone is a real `<button>` with a hidden `<input type=file>`. Progress uses `role="progressbar"`, and status is never shown by colour alone (icon plus text).
- Keyboard: Esc closes the wizard with a confirmation if a job is running (it keeps running), and Enter advances.
- WCAG AA contrast, plus `prefers-reduced-motion`, which turns off bar animation.

### 13.7 Files (web)

`apps/web/src/pages/settings/data-transfer/`:
- `DataTransferSection.tsx`
- `ExportCard.tsx`
- `ImportCard.tsx`
- `ImportWizard.tsx` (steps as `UploadStep.tsx`, `ReviewStep.tsx`, `OptionsStep.tsx`, `RunStep.tsx`, `SummaryStep.tsx`)
- `JobHistory.tsx`
- `FixList.tsx`
- `use-data-transfer-job.ts` (TanStack Query polling with backoff; stops at terminal states)
- `secrets-crypto.ts` (WebCrypto)
- `Progress.tsx` (or add it to `packages/ui-web`)

`AccountAccess.tsx` changes to link to `?settings=data`.

Mobile app (Expo): v1 has no import UI. Settings shows a row that opens the web settings. `// ponytail: web-only wizard; native when users ask`

---

## 14. Code layout

| Path | Contents |
|---|---|
| `packages/contracts/src/data-transfer/{manifest,lines,limits,rpc}.ts` | Schemas (generic) |
| `packages/core/src/data-transfer/` | `archive-writer.ts` (fflate Zip streaming, checksums), `archive-reader.ts` (generalised `agent-import/archive.ts` guards), `collectors/<entity>.ts`, `importers/<entity>.ts`, `plan.ts` (preview and diff), `migrate/`, `paths.ts` (normalisation), `outcomes.ts` (reason → fixAction) |
| `apps/api/src/data-transfer/` | `routes.ts` (oRPC handlers), `upload-download.ts` (Hono PUT/GET with tokens), `tokens.ts` (HMAC), `secrets.ts` |
| `apps/worker/src/data-transfer/` | Job handlers and reconciler registration |
| `packages/adapter-kit/src/interfaces.ts` | `DataTransferCapacity`, optional `MalwareScanner` |
| Cloud-only | the plan-based capacity hook, an audit routing hook and the managed memory provider (not in this repo) |

Each collector/importer pair is about 50–150 lines, one per entity, behind a registry array so the order and the allowlist are in one place.

---

## 15. Edge cases checklist

- Empty account: export still produces manifest and README, and the UI says "Nothing to export yet" while still allowing it.
- Importing into the same instance and the same space it came from: everything shows as unchanged and the job finishes in seconds.
- Importing the same archive twice concurrently: the second hits `CONFLICT import_running`. The same idempotency key returns the existing job.
- Double-click on Export: the idempotency key (generated per click session) returns the same job.
- A bot deleted on the destination after the mapping was made: the mapping is stale, so the item is created again and the mapping updated.
- Source user's timezone or cron is invalid on the destination: the routine is created disabled with `needs_setup: invalid_schedule`.
- A message that references a deleted thread: `skipped: parent_missing`.
- A huge thread (over 1M messages): chunked files and batched inserts; the progress phase shows the thread.
- A thread whose messages fail to decrypt on the source: those messages are exported as items `failed: unreadable_content`, and the export completes with issues.
- Destination space content encryption key missing or rotated: insert goes through the normal encrypt path, so a failure stops that batch and retries.
- Upload interrupted: the job stays `queued` (awaiting upload) for 1 hour, then expires. The user re-chooses the file, which starts a new job.
- Session expires mid-wizard: the job continues server-side. After re-login the user lands on `?settings=data&job=` and sees it.
- Plan downgraded mid-import: runtime plan-limit error → `over_plan_limit`.
- Memory provider key invalid on the destination: `provider_unavailable` with the fix `setup_memory`.
- Archive from a newer minor version with unknown entity files: ignored with a warning in the preview.
- Clock skew in `updatedAt` "newer" checks: compare source time against the stored `sourceUpdatedAt` in the mapping, never against destination times.
- Free edition with no ObjectStorage configured: fall back to the local disk adapter (existing); if none exists, the tab shows "Storage isn't configured" with a docs link.
- Deleting the account while a job runs: jobs are cancelled and archives deleted as part of account deletion (cascade plus an explicit storage delete).

---

## 16. Tests

**Unit** (vitest, `packages/core`, `packages/contracts`):
- manifest and line schemas: valid, unknown fields stripped, version gate, migration v1 → current;
- path normalisation, with a table of more than 40 hostile paths (`../`, `C:\`, `\\?\`, NUL, `CON`, unicode tricks, duplicates by case);
- archive reader limits: bomb ratio, entry count, inflated cap, encrypted entry, symlink entry; reuse and extend `archive.test.ts`;
- writer to reader round trip (in memory) with checksum verification and a tampered-byte detection test;
- conflict-policy decision table (mapped/unmapped × newer/older × skip/update/duplicate × name clash);
- plan-fit selection (most recent first, children `parent_skipped`);
- reason → fixAction mapping completeness, with a test that every reason has i18n text;
- secrets crypto: encrypt/decrypt round trip, wrong passphrase fails, tampered ciphertext fails;
- incremental `since` filtering and tombstones.

**DB integration** (throwaway `postgres:16`, `VERIFY_DATABASE=1`, `apps/api` and `apps/worker`):
- full export to import into a **new** workspace, then deep-equality of every entity (minus ids and secrets);
- re-import the same archive: zero creates, all unchanged;
- incremental: edit 3 bots and add 1 routine on the source, export since last, import, and the destination matches;
- retry: the semantic provider is a fake that fails 50%, then retry-failed brings everything in with no duplicates (contentHash);
- no memory on the destination produces `needs_setup`; connect a fake provider, retry, done;
- plan limit (cloud capacity stub: 2 bots, archive has 5): 2 created, 3 `over_plan_limit`, children skipped; raise the limit, retry, all done;
- cancel mid-run, resume, finish; kill the worker (heartbeat stale), reconciler re-enqueue, finish with no duplicates;
- authorization: a member cannot export a workspace or import into a non-admin space; another user's jobId gives `NOT_FOUND`; the download token for another user fails; the token expires;
- RLS: a direct query as another user returns no job rows;
- rate limits and the "one running" conflicts;
- cross-edition: a cloud archive (with cloud-only columns such as `avatarSet`) into the free schema produces drops and notes, and a free archive into cloud imports cleanly;
- the sweep expires archives and deletes storage objects;
- account deletion cancels jobs and deletes archives.

**Web** (vitest plus Testing Library):
- every wizard step and state (loading, empty, error, expired, restricted);
- tooltips reachable by keyboard;
- progressbar ARIA;
- polling backoff stops at terminal states.

**E2E** (Playwright, isolated profile, local stack):
- export everything and download (assert the zip opens and `manifest.json` validates);
- import into a new workspace with live ticks reaching 100%, summary shown, Retry disabled when nothing failed;
- update `apps/web/e2e/settings-shell.spec.ts` and `fixtures/settings-order-shots.tsx` for the new `data` section;
- 375 px mobile screenshots of the tab and each wizard step.

**Security tests:**
- malicious zips (traversal, bomb, 200k entries, oversized line) are rejected without OOM; assert the memory high-water mark stays under 256 MB in the worker test;
- no secret values appear in the archive (scan the archive bytes for seeded fake secrets);
- logs and item `detail` contain no seeded message content.

---

## 17. Rollout

1. Contracts plus migration plus core writer/reader with tests.
2. Export path: collectors, worker, download, the export card and history.
3. Import path: upload, validate, preview, run, the wizard and summary.
4. Semantic memory and secrets.
5. Incremental and retry.
6. Cloud capacity hook and audit hook.
7. Locale extraction.
8. Port the generic parts to `origin/main` with no Krypton-prefixed files.

Feature flag `dataTransferEnabled` (settings row, default **on** in dev and staging, **off** in prod until the owner turns it on). No production deploy is part of this work.

Skipped:
- revision history export (latest revision only);
- org-admin visibility of other users' jobs;
- a native mobile wizard;
- a bundled virus scanner (optional ClamAV hook only).

Add them if users ask or a compliance need appears.

---

## Implementation notes (first pass)

What this branch ships, and where it differs from the design above.

**Built**
- Tables `data_transfer_jobs`, `data_transfer_items`, `data_transfer_mappings`, `data_transfer_instances` (migration `20261031100000_data_transfer`, additive), with row security: jobs and items by user, mappings by Space.
- Contracts in `packages/contracts/src/data-transfer.ts`; RPC router `dataTransfer.*` (overview, estimate, createExport, createImport, preview, confirmImport, get, items, list, cancel, resume, retry, downloadUrl, extend, delete).
- Streaming upload (`PUT /api/v1/data-transfer/uploads/:jobId`) and download (`GET /api/v1/data-transfer/downloads/:jobId`) outside RPC. Each needs the session plus a 15-minute HMAC token bound to user and job. Uploads must be same-origin and match the declared size.
- Core zip writer and hardened reader (`packages/core/src/data-transfer`), NDJSON lines checked with zod, SHA-256 per file.
- Worker jobs `data_transfer.export`, `data_transfer.validate` and `data_transfer.import`, plus a 5-minute sweep: stale jobs run again (3 attempts), unconfirmed uploads expire, expired archives and orphan objects are deleted, rows older than 90 days are pruned.
- Archives are sealed at rest with the Space key when content encryption is on.
- Idempotent import: source ids map to target ids per Space; messages dedupe by a per-thread nonce; importing the same file again reuses the workspace an earlier import created.
- Plan fit: bots beyond the plan are listed `over_plan_limit` and can be retried after an upgrade. The capacity check is a hook: the cloud edition supplies it from plan limits, the free edition has none.
- Settings > Export & import: export card, import wizard (choose file, review, options, import, summary), "What needs fixing" groups with one action each, and history with download, extend, cancel and delete.
- Feature flag: env `DATA_TRANSFER_ENABLED` (`true`/`false`). Unset means on outside production and off in production. The self-host compose files set it to `true` by default.

**Deferred**
- Opt-in encrypted secrets file (section 4). Archives never contain secret values; MCP servers come in disabled with empty env and header values.
- Computer files and artifacts, boards and tickets, scratchpad, capabilities, settings and preferences, taught and catalog skills.
- Email and push notifications when a job finishes (section 12); the page polls.
- Moving the single-bot export onto the new collectors.
- Admin audit rows; the API writes structured `audit data_transfer.*` log lines instead.
- Optional virus-scan hook, the mobile row, and explicit archive deletion on account deletion (the orphan sweep removes it within 2 days).
- A database check at confirm time stands in for a session advisory lock on "one import per destination".
- The wizard opens inline in the section rather than in a sheet.
- Translation catalogs: strings are English source; extraction runs with the next catalog pass.
- The flag is an env variable, not a settings row.
