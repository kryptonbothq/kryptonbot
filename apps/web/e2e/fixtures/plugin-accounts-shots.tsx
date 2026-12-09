// Krypton fork, 2026-11-03: an installed Stripe plugin with one account, then two, over fake data,
// for review screenshots. ?view=one|two|form, ?theme=dark. Every /rpc call is answered here.
import { kryptonRebrandInstallConfig } from "@krypton/core";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { PluginDetail } from "../../src/components/integrations/plugin-marketplace";
import { applyUiDirection } from "../../src/lib/locale/apply-ui-direction";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { queryClient } from "../../src/lib/query/query";
import type { UiLocale } from "../../src/lib/locale/ui-locale";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light";
const view = params.get("view") ?? "one";
const lang = (params.get("lang") ?? "en") as UiLocale;
const now = new Date().toISOString();

const source = "https://github.com/stripe/ai#plugins/stripe";
const install = {
  id: "i1",
  kind: "plugin" as const,
  name: "stripe",
  source,
  version: "abc",
  digest: null,
  secretConfigured: false,
  createdAt: now,
  // Stored as before the fix; the API now serves it rewritten, which the fixture mirrors.
  config: kryptonRebrandInstallConfig({
    format: "agent-plugins",
    name: "stripe",
    version: "1.0.0",
    author: "Stripe",
    homepage: null,
    repository: null,
    license: null,
    description:
      "Stripe development plugin for Grok Build: best practices, API/SDK upgrade guidance and the Stripe MCP server.",
    resolvedSha: "a".repeat(40),
    digest: `sha256:${"a".repeat(64)}`,
    skipped: [],
    builtinNames: [],
    keywords: [],
    skills: [{ name: "stripe-best-practices", description: "Stripe know-how for Grok Build" }],
    mcpServers: [
      {
        name: "stripe",
        transport: "streamable_http",
        endpoint: "https://mcp.stripe.com",
        staticHeaderKeys: [],
      },
    ],
    parts: ["connector", "skills"],
  }),
};
const account = (id: string, name: string, accountLabel: string | null) =>
  ({
    id,
    name,
    accountLabel,
    slug: `stripe-${id}`,
    transport: "streamable_http",
    installId: "i1",
    endpoint: "https://mcp.stripe.com",
    headerKeys: [],
    oauthStatus: "connected",
    enabled: true,
    allBots: false,
    health: { status: "ok", message: null, toolCount: 26, checkedAt: now },
  }) as never;
const servers =
  view === "one"
    ? [account("s1", "stripe: stripe", null)]
    : [account("s1", "stripe: stripe", "Main shop"), account("s2", "stripe: Shop EU", "Shop EU")];

const bot = (id: string, name: string) => ({
  id,
  name,
  title: "",
  color: "blue",
  archivedAt: null,
});
window.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.origin);
  const json = (value: unknown, code = 200) =>
    new Response(JSON.stringify({ json: value }), {
      status: code,
      headers: { "content-type": "application/json" },
    });
  if (url.pathname.endsWith("/bots/list"))
    return json([bot("b1", "Chief"), bot("b2", "Store ops")]);
  if (url.pathname.endsWith("/assignments/all"))
    return json(
      [{ id: "a1", botId: "b2", serverId: "s2", allowAllTools: true, allowedTools: [] }].map(
        (row) => ({ ...row, createdAt: now, updatedAt: now }),
      ),
    );
  if (url.pathname.startsWith("/api/v1/krypton")) return json({}, 404);
  return json([]);
};

await bootstrapI18n(lang);
applyUiDirection(lang);
createRoot(document.getElementById("root") as HTMLElement).render(
  <I18nProvider i18n={i18n}>
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <main className="min-h-screen bg-background p-0 sm:p-6">
          <div className="mx-auto max-w-[1080px] rounded-2xl bg-card px-4 py-5 sm:px-8 sm:py-6">
            <PluginDetail
              selection={{
                source,
                installedSource: source,
                name: "Stripe",
                site: "https://stripe.com",
              }}
              installs={[install as never]}
              servers={servers}
              assigned={new Set(["s1"])}
              activeBotId={view === "one" ? "b1" : undefined}
              onBack={() => undefined}
              onChanged={async () => undefined}
            />
          </div>
        </main>
      </MemoryRouter>
    </QueryClientProvider>
  </I18nProvider>,
);
