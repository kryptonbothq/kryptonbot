// Settings, Export & import over fake data, for review screenshots.
// ?view=export|exporting|review|run|summary|empty|disabled and ?theme=dark.
// Every /rpc call is answered here; nothing leaves the page.
import type {
  DataTransferItem,
  DataTransferJob,
  DataTransferOverview,
  DataTransferPreview,
} from "@krypton/contracts";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { queryClient } from "../../src/lib/query/query";
import { rpc as shellRpcClient } from "../../src/lib/query/rpc";
import { SettingsOverlay } from "../../src/pages/settings/SettingsOverlay";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "export";
document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light";

const IMPORT_ID = "6f1c2a4e-3b9d-4c8e-9a71-0d2f5b8e7c11";
const EXPORT_ID = "0b6e1f2a-7c3d-4e5f-8a9b-1c2d3e4f5a6b";
const RUNNING_EXPORT_ID = "1a2b3c4d-5e6f-4a8b-9c0d-1e2f3a4b5c6d";
const sid = (id: string) => `inst-7f3a:${id}`;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const daysAhead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const counter = (total: number, done = total, failed = 0, needsSetup = 0) => ({
  total,
  done,
  failed,
  skipped: 0,
  needsSetup,
});

function job(over: Partial<DataTransferJob>): DataTransferJob {
  return {
    id: EXPORT_ID,
    kind: "export",
    status: "completed",
    scopeLabel: "Everything",
    createdAt: hoursAgo(26),
    finishedAt: hoursAgo(26),
    expiresAt: daysAhead(6),
    archiveBytes: 48_320_512,
    fileName: "krypton-export-account-20261027.zip",
    incremental: false,
    parentJobId: null,
    progress: { phase: "done", percent: 100, byEntity: {} },
    totals: { created: 4_212 },
    canDownload: true,
    canRetry: false,
    canCancel: false,
    canResume: false,
    canExtend: true,
    error: null,
    ...over,
  };
}

const lastExport = job({});
const runningExport = job({
  id: RUNNING_EXPORT_ID,
  status: "running",
  createdAt: hoursAgo(0.05),
  finishedAt: null,
  expiresAt: null,
  archiveBytes: null,
  fileName: null,
  progress: {
    phase: "collecting",
    percent: 62,
    byEntity: {
      workspaces: counter(2),
      bots: counter(9),
      threads: counter(14),
      messages: counter(5_400, 2_960),
    },
  },
  canDownload: false,
  canCancel: true,
  canExtend: false,
});
const importJob = (status: DataTransferJob["status"]): DataTransferJob =>
  job({
    id: IMPORT_ID,
    kind: "import",
    status,
    scopeLabel: "krypton-export-account-20261020.zip",
    createdAt: hoursAgo(0.1),
    finishedAt: status === "completed_with_issues" ? hoursAgo(0.02) : null,
    expiresAt: daysAhead(1),
    archiveBytes: 31_884_190,
    fileName: "krypton-export-account-20261020.zip",
    progress:
      status === "running"
        ? {
            phase: "messages",
            percent: 71,
            byEntity: {
              workspaces: counter(1),
              skills: counter(3),
              mcpServers: counter(2, 2, 0, 2),
              botSections: counter(2),
              bots: counter(6),
              groups: counter(1),
              routines: counter(4),
              threads: counter(8),
              messages: counter(3_120, 1_910),
              memoryDocuments: counter(12, 0),
              semanticMemory: counter(240, 0),
            },
          }
        : {
            phase: "done",
            percent: 100,
            byEntity: {
              workspaces: counter(1),
              skills: counter(3),
              mcpServers: counter(2, 2, 0, 2),
              bots: counter(6, 6, 0, 1),
              routines: counter(4),
              threads: counter(8),
              messages: counter(3_120),
              memoryDocuments: counter(12),
              semanticMemory: counter(240, 240, 3, 0),
              connections: counter(2, 2, 0, 2),
            },
          },
    totals:
      status === "completed_with_issues"
        ? { created: 3_398, skipped: 2, needs_setup: 4, failed: 3, over_plan_limit: 1 }
        : {},
    canDownload: false,
    canRetry: status === "completed_with_issues",
    canCancel: status === "running",
    canExtend: false,
  });

const overview: DataTransferOverview = {
  enabled: view !== "disabled",
  edition: "cloud",
  workspaces: [
    { id: "ws-home", name: "Home", role: "owner", botCount: 7 },
    { id: "ws-acme", name: "Acme client", role: "member", botCount: 2 },
  ],
  bots: [
    { id: "b1", workspaceId: "ws-home", name: "Chief" },
    { id: "b2", workspaceId: "ws-home", name: "Scout" },
    { id: "b3", workspaceId: "ws-home", name: "Inbox triage" },
    { id: "b4", workspaceId: "ws-acme", name: "Acme support" },
  ],
  lastExport: view === "empty" ? null : lastExport,
  running: view === "exporting" ? [runningExport] : [],
  limits: {
    maxUploadBytes: 2 * 1024 ** 3,
    retentionDays: 7,
    exportsLeftToday: 9,
    importsLeftToday: 10,
  },
  memory: { configured: true },
  importBlocked: null,
};

const preview: DataTransferPreview = {
  job: importJob("awaiting_confirm"),
  manifest: {
    sourceEdition: "free",
    createdAt: hoursAgo(170),
    scopeKind: "account",
    incremental: false,
    appVersion: "1.42.0",
  },
  workspaces: [{ sid: sid("ws1"), name: "Home" }],
  bots: ["Chief", "Scout", "Inbox triage", "Researcher", "Writer", "Ops"].map((name, index) => ({
    sid: sid(`bot${index}`),
    name,
    updatedAt: hoursAgo(200 - index * 10),
  })),
  entities: {
    workspaces: { total: 1, new: 1, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    skills: { total: 3, new: 2, update: 0, unchanged: 0, nameClash: 1, deleted: 0 },
    mcpServers: { total: 2, new: 2, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    bots: { total: 6, new: 6, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    routines: { total: 4, new: 4, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    threads: { total: 8, new: 8, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    messages: { total: 3_120, new: 3_120, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    memoryDocuments: { total: 12, new: 12, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    semanticMemory: { total: 240, new: 240, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
    connections: { total: 2, new: 2, update: 0, unchanged: 0, nameClash: 0, deleted: 0 },
  },
  planFit: {
    bots: { total: 6, limit: 5 },
    workspaces: { total: 1, limit: 3 },
  },
  memory: { archiveHas: 240, destinationConfigured: true },
  warnings: [
    {
      code: "semantic_memory",
      text: "Connected memory is copied as text; your memory provider re-indexes it.",
    },
  ],
  invalidRows: [],
};

const item = (
  entity: DataTransferItem["entity"],
  label: string,
  outcome: DataTransferItem["outcome"],
  reason: DataTransferItem["reason"],
  fixAction: DataTransferItem["fixAction"],
): DataTransferItem => ({
  entity,
  sid: sid(label.toLowerCase().replace(/\W+/g, "-")),
  label,
  outcome,
  reason,
  fixAction,
  targetId: null,
});
const items: DataTransferItem[] = [
  item("bots", "Ops", "over_plan_limit", "over_plan_limit", "upgrade_or_remove"),
  item("mcpServers", "Linear", "needs_setup", "mcp_needs_setup", "open_mcp"),
  item("mcpServers", "Postgres (staging)", "needs_setup", "mcp_needs_setup", "open_mcp"),
  item("connections", "Gmail", "skipped", "reconnect_required", "open_integrations"),
  item("connections", "GitHub", "skipped", "reconnect_required", "open_integrations"),
  item("semanticMemory", "3 memories", "failed", "provider_unavailable", "retry_later"),
];

const rpc: Record<string, (input: Record<string, unknown>) => unknown> = {
  "dataTransfer/overview": () => overview,
  "dataTransfer/estimate": () => ({
    counts: { workspaces: 1, bots: 7, threads: 14, messages: 5_400, memoryDocuments: 18 },
    items: 5_440,
  }),
  "dataTransfer/list": () => ({
    jobs:
      view === "empty"
        ? []
        : [
            ...(view === "exporting" ? [runningExport] : []),
            lastExport,
            job({
              id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
              kind: "import",
              scopeLabel: "krypton-export-bots-20261012.zip",
              createdAt: hoursAgo(300),
              finishedAt: hoursAgo(299),
              status: "completed_with_issues",
              totals: { created: 88, needs_setup: 2 },
              canDownload: false,
              canExtend: false,
              canRetry: true,
            }),
            job({
              id: "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f",
              createdAt: hoursAgo(500),
              finishedAt: hoursAgo(500),
              status: "expired",
              incremental: true,
              canDownload: false,
              canExtend: false,
            }),
          ],
    nextCursor: null,
  }),
  "dataTransfer/get": () =>
    importJob(
      view === "review" ? "awaiting_confirm" : view === "run" ? "running" : "completed_with_issues",
    ),
  "dataTransfer/preview": () => preview,
  "dataTransfer/items": (input) => {
    const fix = input.fixAction as string | undefined;
    const list = fix ? items.filter((entry) => entry.fixAction === fix) : items;
    const fixes: Record<string, number> = {};
    for (const entry of items)
      if (entry.fixAction) fixes[entry.fixAction] = (fixes[entry.fixAction] ?? 0) + 1;
    return { items: list, nextCursor: null, fixes };
  },
};

window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  const json = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });
  if (url.pathname.startsWith("/rpc/")) {
    const path = url.pathname.slice("/rpc/".length);
    let body: { json?: Record<string, unknown> } = {};
    try {
      body = JSON.parse(
        String(init?.body ?? (input instanceof Request ? await input.text() : "{}")),
      );
    } catch {
      body = {};
    }
    const handler = rpc[path];
    return json({ json: handler ? handler(body.json ?? {}) : [] });
  }
  return json({}, 404);
};

// The section reads ?job= to reopen an import, as a link from a notification would.
if (view === "review" || view === "run" || view === "summary")
  history.replaceState(
    null,
    "",
    `${location.pathname}?view=${view}&settings=data&job=${IMPORT_ID}`,
  );

await bootstrapI18n();
createRoot(document.getElementById("root") as HTMLElement).render(
  <I18nProvider i18n={i18n}>
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <main className="min-h-screen bg-background text-foreground">
          <SettingsOverlay
            shellRpc={shellRpcClient}
            email="ada@acme.test"
            name="Ada"
            section="data"
            onSectionChange={() => undefined}
            labs={[]}
            labsAvailable={[]}
            onLabsChange={async () => undefined}
            onClose={() => undefined}
            timezone={null}
            onTimezoneChange={async () => undefined}
            billingEnabled
          />
        </main>
      </MemoryRouter>
    </QueryClientProvider>
  </I18nProvider>,
);
