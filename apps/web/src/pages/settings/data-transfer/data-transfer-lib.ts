import type {
  DataTransferEntityKind,
  DataTransferFixAction,
  DataTransferJob,
  DataTransferReason,
} from "@krypton/contracts";
import { DATA_TRANSFER_TERMINAL, DATA_TRANSFER_UPLOAD_TOKEN_HEADER } from "@krypton/contracts";
import { t } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { rpc, withSpaceHeaders } from "../../../lib/query/rpc";

/** Polling starts at 2 s and backs off to 10 s while nothing changes; it stops when the job ends. */
export const POLL_MIN_MS = 2_000;
export const POLL_MAX_MS = 10_000;

export function nextPollDelay(previous: number, changed: boolean): number {
  if (changed) return POLL_MIN_MS;
  return Math.min(POLL_MAX_MS, Math.round(previous * 1.5));
}

export function isTerminal(job: Pick<DataTransferJob, "status"> | null | undefined): boolean {
  return Boolean(job && DATA_TRANSFER_TERMINAL.has(job.status));
}

/** One job, live until it finishes. Network loss keeps the last progress on screen. */
export function useDataTransferJob(jobId: string | null, initial?: DataTransferJob | null) {
  const delay = useRef(POLL_MIN_MS);
  const lastSeen = useRef("");
  return useQuery({
    queryKey: ["data-transfer", "job", jobId],
    queryFn: async () => {
      const job = await rpc.dataTransfer.get({ jobId: jobId! });
      const fingerprint = `${job.status}:${job.progress.percent}:${job.progress.phase}`;
      delay.current = nextPollDelay(delay.current, fingerprint !== lastSeen.current);
      lastSeen.current = fingerprint;
      return job;
    },
    enabled: Boolean(jobId),
    initialData: initial && initial.id === jobId ? initial : undefined,
    refetchInterval: (query) => (isTerminal(query.state.data) ? false : delay.current),
    retry: 3,
    staleTime: 0,
  });
}

export class UploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Streams the file with real progress; XHR is the browser API that reports upload bytes. */
export function uploadArchive(
  url: string,
  token: string,
  file: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.withCredentials = true;
    for (const [key, value] of withSpaceHeaders()) request.setRequestHeader(key, value);
    request.setRequestHeader(DATA_TRANSFER_UPLOAD_TOKEN_HEADER, token);
    request.setRequestHeader("content-type", "application/zip");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) return resolve();
      let message = t`The upload stopped. Try again.`;
      try {
        const body = JSON.parse(request.responseText) as { error?: string };
        if (body.error) message = body.error;
      } catch {
        // Keep the default message.
      }
      reject(new UploadError(message, request.status));
    };
    request.onerror = () => reject(new UploadError(t`Could not reach the server`, 0));
    request.onabort = () => reject(new UploadError(t`Upload cancelled`, 0));
    signal?.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

/** A quick check before uploading: a zip, within the size limit. */
export async function checkArchiveFile(
  file: File,
  maxBytes: number,
): Promise<"ok" | "not_zip" | "too_large" | "empty"> {
  if (file.size === 0) return "empty";
  if (file.size > maxBytes) return "too_large";
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return ZIP_MAGIC.every((byte, index) => head[index] === byte) ? "ok" : "not_zip";
}

export function idempotencyKey(): string {
  return `dt-${crypto.randomUUID()}`;
}

export function entityLabel(kind: DataTransferEntityKind): string {
  switch (kind) {
    case "workspaces":
      return t`Workspaces`;
    case "skills":
      return t`Skills`;
    case "mcpServers":
      return t`MCP servers`;
    case "botSections":
      return t`Sections`;
    case "bots":
      return t`Bots`;
    case "groups":
      return t`Groups`;
    case "routines":
      return t`Routines`;
    case "threads":
      return t`Chats`;
    case "messages":
      return t`Messages`;
    case "memoryDocuments":
      return t`Built-in memory`;
    case "semanticMemory":
      return t`Connected memory`;
    case "connections":
      return t`App connections`;
  }
}

export function reasonText(reason: DataTransferReason): string {
  switch (reason) {
    case "memory_not_configured":
      return t`Your connected memory isn't set up here.`;
    case "provider_unavailable":
      return t`The memory service didn't respond.`;
    case "over_plan_limit":
      return t`Your plan's limit is reached.`;
    case "parent_skipped":
      return t`Skipped because its bot wasn't imported.`;
    case "parent_missing":
      return t`Its chat is missing here.`;
    case "needs_key":
      return t`Add the API key for this model.`;
    case "mcp_needs_setup":
      return t`Imported turned off. Add its key or sign in, then turn it on.`;
    case "mcp_stdio_admin_only":
      return t`Local MCP servers can only be added by an admin.`;
    case "reconnect_required":
      return t`Sign in to this app again.`;
    case "invalid_row":
      return t`This entry in the file is damaged.`;
    case "unreadable_content":
      return t`This chat couldn't be read.`;
    case "invalid_schedule":
      return t`Its schedule isn't valid here, so it's off.`;
    case "checksum_mismatch":
      return t`Part of the file is corrupted.`;
    case "destination_newer":
      return t`Kept your newer version here.`;
    case "unchanged":
      return t`Already here.`;
    case "name_conflict":
      return t`Imported with "(imported)" added to its name.`;
    case "cloud_only":
      return t`Not available in Krypton Free.`;
    case "account_restricted":
      return t`Billing needs attention before importing.`;
    case "no_access":
      return t`You no longer own or administer this workspace.`;
    case "internal":
      return t`Something went wrong. Retry.`;
  }
}

export function fixLabel(fix: DataTransferFixAction, count: number): string {
  switch (fix) {
    case "setup_memory":
      return t`Set up memory, then retry (${count})`;
    case "retry_later":
      return t`Retry memories later (${count})`;
    case "upgrade_or_remove":
      return t`Upgrade or remove bots (${count})`;
    case "retry_after_parent":
      return t`Waiting on their bot (${count})`;
    case "open_providers":
      return t`Add API keys (${count})`;
    case "open_mcp":
      return t`Set up MCP servers (${count})`;
    case "open_integrations":
      return t`Reconnect apps (${count})`;
    case "reupload":
      return t`Upload the file again (${count})`;
    case "open_billing":
      return t`Open billing (${count})`;
    case "retry":
      return t`Retry (${count})`;
  }
}

/** Where each fix sends the person; settings sections are URL state. */
export function fixHref(fix: DataTransferFixAction): string | null {
  switch (fix) {
    case "setup_memory":
      return "?settings=memory";
    case "open_providers":
      return "?settings=providers";
    case "open_mcp":
      return "?mcp";
    case "open_integrations":
      return "?integrations";
    case "open_billing":
    case "upgrade_or_remove":
      return "?settings=billing";
    default:
      return null;
  }
}

export function statusText(job: DataTransferJob): string {
  switch (job.status) {
    case "awaiting_upload":
      return t`Uploading`;
    case "queued":
      return t`Waiting to start`;
    case "validating":
      return t`Checking file`;
    case "awaiting_confirm":
      return t`Ready to import`;
    case "running":
      return job.kind === "export" ? t`Exporting` : t`Importing`;
    case "cancelling":
      return t`Stopping`;
    case "cancelled":
      return t`Stopped`;
    case "completed":
      return t`Done`;
    case "completed_with_issues": {
      const count =
        (job.totals.failed ?? 0) +
        (job.totals.needs_setup ?? 0) +
        (job.totals.over_plan_limit ?? 0);
      return t`${count} need attention`;
    }
    case "failed":
      return t`Failed`;
    case "expired":
      return t`File deleted`;
  }
}

export function daysLeft(expiresAt: string | null, now = Date.now()): number | null {
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 86_400_000));
}

export function phaseText(phase: string): string {
  switch (phase) {
    case "collecting":
      return t`Collecting your bots and chats…`;
    case "memory":
      return t`Reading connected memory…`;
    case "packing":
      return t`Packing the file…`;
    case "checking":
      return t`Checking the file…`;
    case "uploading":
      return t`Uploading…`;
    case "done":
      return t`Done`;
    case "workspaces":
    case "skills":
    case "mcpServers":
    case "botSections":
    case "bots":
    case "groups":
    case "routines":
    case "threads":
    case "messages":
    case "memoryDocuments":
    case "semanticMemory":
    case "connections":
      return t`Importing ${entityLabel(phase as DataTransferEntityKind).toLowerCase()}…`;
    default:
      return t`Starting…`;
  }
}

export function fixButtonLabel(fix: DataTransferFixAction): string {
  switch (fix) {
    case "setup_memory":
      return t`Set up memory`;
    case "open_providers":
      return t`Open providers`;
    case "open_mcp":
      return t`Open MCP servers`;
    case "open_integrations":
      return t`Open apps`;
    case "open_billing":
    case "upgrade_or_remove":
      return t`See plans`;
    default:
      return t`Open`;
  }
}

export function refusalText(code: string, message: string): string {
  if (code === "unsupported_version")
    return t`This file was made by a newer Krypton. Update Krypton to import it.`;
  if (code === "too_large") return t`This file is too large to import.`;
  if (code === "invalid_archive") return t`This isn't a Krypton export, or it's damaged.`;
  if (code === "worker_lost") return t`The import stopped responding. Try again.`;
  return message;
}
