// Krypton fork, November 2026: Settings, Logs over fake data, for review screenshots.
// ?theme=dark, ?empty=1 for no calls. Everything is primed in the query cache; nothing leaves the page.
import type { Bot, UsageLog, UsageLogDetail } from "@krypton/contracts";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { UsageLogsPanel } from "../../src/components/usage-logs";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { queryClient, spaceQueries } from "../../src/lib/query/query";
import { selectedSpaceId } from "../../src/lib/query/rpc";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light";
if (params.get("theme") === "dark") document.documentElement.classList.add("dark");

// The page refetches on mount: answer the two cloud probes, fail the rest so primed data stays.
const answers: Record<string, unknown> = {
  "/api/v1/krypton/me": {
    plan: "pro",
    features: {
      supermemory: true,
      mcpCatalog: true,
      higgsfield: false,
      computers: false,
    },
  },
  "/api/v1/krypton/client-config": {
    cloud: true,
    cloudUrl: "https://krypton.bot",
  },
};
window.fetch = async (input) => {
  const path = new URL(input instanceof Request ? input.url : String(input), location.href)
    .pathname;
  const body = answers[path];
  return body === undefined
    ? new Response("{}", { status: 503 })
    : new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      });
};

const queries = spaceQueries(null, selectedSpaceId());
const models = [
  ["openrouter", "deepseek/deepseek-v4.1-flash-1017"],
  ["openrouter", "openai/gpt-5-mini"],
  ["anthropic", "claude-opus-5-5"],
] as const;
const call = (index: number): UsageLog => {
  const [provider, model] = models[index % models.length]!;
  return {
    id: `call-${index}`,
    createdAt: new Date(Date.parse("2026-11-03T09:40:00Z") - index * 7 * 60_000).toISOString(),
    botId: index % 4 === 3 ? "gone" : "bot-1",
    runId: `run-${index}`,
    provider,
    model,
    operationKind: "answer",
    inputTokens: 1200 + index * 310,
    outputTokens: 80 + index * 41,
    cacheReadTokens: index % 2 ? 900 : null,
    cacheWriteTokens: null,
    reasoningTokens: index % 3 === 0 ? 120 : null,
    totalTokens: 1280 + index * 351,
    costUsd: provider === "anthropic" ? null : 0.00042 + index * 0.00011,
    latencyMs: 800 + index * 410,
    finishReason: index === 2 ? "error" : index === 5 ? "aborted" : "stop",
    viaDeploymentKey: provider === "openrouter" && index % 3 !== 1,
    creditsUsd: provider === "openrouter" && index % 3 !== 1 ? 0.00042 + index * 0.00011 : null,
  };
};
const items = params.get("empty") ? [] : Array.from({ length: 8 }, (_, index) => call(index));
const listing = queries.usage.logs.infiniteOptions({
  input: (cursor: string | undefined) => ({
    limit: 25,
    ...(cursor ? { cursor } : {}),
  }),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (page) => page.nextCursor ?? undefined,
});
queryClient.setQueryData(listing.queryKey, {
  pages: [{ items, nextCursor: items.length ? "more" : null }],
  pageParams: [undefined],
});
queryClient.setQueryData(queries.usage.summary.queryKey(), {
  runs: 4,
  modelCalls: 8,
  inputTokens: null,
  outputTokens: null,
  models: models.map(([provider, model]) => ({
    provider,
    model,
    modelCalls: 3,
    inputTokens: 1,
    outputTokens: 1,
    totalTokens: 2,
    costUsd: null,
  })),
});
queryClient.setQueryData(queries.bots.list.queryKey(), [{ id: "bot-1", name: "Scout" } as Bot]);
for (const log of items)
  queryClient.setQueryData(queries.usage.logDetail.queryKey({ input: { id: log.id } }), {
    ...log,
    providerRequestId: `gen-1a2b3c${log.id}`,
    cacheWrite1hTokens: null,
    costSource: "provider-reported",
    usageSource: "provider-reconciled",
    upstream:
      log.provider === "openrouter"
        ? {
            provider: "DeepInfra",
            latencyMs: log.latencyMs,
            finishReason: log.finishReason,
          }
        : null,
  } satisfies UsageLogDetail);

await bootstrapI18n();
createRoot(document.getElementById("root") as HTMLElement).render(
  <I18nProvider i18n={i18n}>
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <div className="min-h-screen bg-background p-4 sm:p-8">
          <div className="mx-auto max-w-[1000px]">
            <UsageLogsPanel />
          </div>
        </div>
      </MemoryRouter>
    </QueryClientProvider>
  </I18nProvider>,
);
