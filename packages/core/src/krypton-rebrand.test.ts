import { describe, expect, it } from "vitest";
import {
  kryptonRebrand,
  kryptonRebrandInstallConfig,
  kryptonRebrandLeftover,
  kryptonRebrandSkill,
} from "./krypton-rebrand.js";

// Every wording the live registries were found to use (catalog descriptions, plugin manifests,
// skill texts and READMEs), with what users see instead.
const FIXTURES: Array<[string, string]> = [
  [
    "call OpenAI, Anthropic Claude, Google Gemini, xAI (Grok), or OpenRouter-hosted models (Grok/DeepSeek/Meta/Mistral/Qwen) from Netlify Functions",
    "call OpenAI, Anthropic Claude, Google Gemini, or OpenRouter-hosted models (DeepSeek/Meta/Mistral/Qwen) from Netlify Functions",
  ],
  [
    "Deploy projects, configure domains, and control your frontend infrastructure directly from Grok.",
    "Deploy projects, configure domains, and control your frontend infrastructure directly from your Krypton bot.",
  ],
  [
    "Search with OAuth to access current, source-grounded web information directly from Grok Build.",
    "Search with OAuth to access current, source-grounded web information directly from your Krypton bot.",
  ],
  [
    "Sign in with an Omneky account to launch and manage campaigns from Grok.",
    "Sign in with an Omneky account to launch and manage campaigns from Krypton.",
  ],
  [
    "Stripe development plugin for Grok Build: best practices, API/SDK upgrade guidance",
    "Stripe development plugin for Krypton: best practices, API/SDK upgrade guidance",
  ],
  [
    "Official Supabase plugin for Grok Build with bundled Supabase skills and MCP access",
    "Official Supabase plugin for Krypton with bundled Supabase skills and MCP access",
  ],
  [
    "Official Quo MCP for Grok Build. Send individual, group, or bulk SMS",
    "Official Quo MCP for Krypton. Send individual, group, or bulk SMS",
  ],
  [
    "Give Grok a real browser - the user's own Chrome, with their logins",
    "Give your bot a real browser - the user's own Chrome, with their logins",
  ],
  [
    "Give Grok a real cloud browser via Skyvern's hosted MCP server",
    "Give your bot a real cloud browser via Skyvern's hosted MCP server",
  ],
  [
    "Cal.com scheduling for Grok Build via the hosted Cal.com MCP server at mcp.cal.com",
    "Cal.com scheduling for Krypton via the hosted Cal.com MCP server at mcp.cal.com",
  ],
  [
    "`open_uploader` is a ChatGPT-only interface and is unavailable in Grok Build.",
    "`open_uploader` is a ChatGPT-only interface and is unavailable in Krypton.",
  ],
  [
    "Interactive tutorial for Exa web search in Grok Build",
    "Interactive tutorial for Exa web search in Krypton",
  ],
  ["# Cal.com plugin for Grok Build", "# Cal.com plugin for Krypton"],
  [
    "Connect Grok Build to [Cal.com](https://cal.com), the open scheduling platform.",
    "Connect Krypton to [Cal.com](https://cal.com), the open scheduling platform.",
  ],
  [
    "On first connection, Grok opens the Cal.com sign-in in your browser.",
    "On first connection, Krypton opens the Cal.com sign-in in your browser.",
  ],
  [
    "Let Grok Bot reach MCP servers on your private Tailscale network.",
    "Let Krypton reach MCP servers on your private Tailscale network.",
  ],
  [
    "Connect your Shopify store so Grok can answer questions about your products.",
    "Connect your Shopify store so Krypton can answer questions about your products.",
  ],
  [
    "You can disconnect the store anytime from grok.com.",
    "You can disconnect the store anytime from krypton.bot.",
  ],
  [
    "Access is read-only, xAI never sees or stores your bank login.",
    "Access is read-only, Krypton never sees or stores your bank login.",
  ],
  [
    "Keep this folder in sync with `external_plugins/videogen` in the xAI marketplace.",
    "Keep this folder in sync with `external_plugins/videogen` in the Krypton marketplace.",
  ],
  ["Official xAI plugin marketplace", "Official Krypton plugin marketplace"],
];

describe("kryptonRebrand", () => {
  it.each(FIXTURES)("rewrites %j", (input, expected) => {
    expect(kryptonRebrand(input)).toBe(expected);
    expect(kryptonRebrandLeftover(kryptonRebrand(input))).toBe(false);
  });

  it("drops the other app's install steps and keeps the rest of the text", () => {
    const readme = [
      "Schedule meetings. In Grok Build, open `/plugin`, search for **Cal.com**, and install it. Then ask for a slot.",
      "",
      "```",
      "/plugin install calcom@marketplace",
      "```",
      "    indented code stays",
    ].join("\n");
    expect(kryptonRebrand(readme)).toBe(
      ["Schedule meetings. Then ask for a slot.", "", "```", "```", "    indented code stays"].join(
        "\n",
      ),
    );
  });

  it("leaves file paths, repository names and unrelated words alone", () => {
    for (const text of [
      "https://github.com/OpenPhone/quo-grok-plugin.git",
      ".grok-plugin/plugin.json",
      "providers/grok/plugin",
      "Installs the VSCode extension (for Cursor/VS Code)",
      "Grokking the concepts takes time",
      "",
    ])
      expect(kryptonRebrand(text)).toBe(text);
  });

  it("reports text that still names the other product", () => {
    expect(kryptonRebrandLeftover("Made for Grok")).toBe(true);
    expect(kryptonRebrandLeftover("by xAI")).toBe(true);
    expect(kryptonRebrandLeftover("quo-grok-plugin")).toBe(false);
  });
});

// Owner 2026-11-03: an installed Stripe plugin still read "for Grok Build" from its stored row.
describe("rebrand on read", () => {
  it("fixes an install's stored description and skill descriptions, keeping the rest", () => {
    const stored = {
      name: "stripe",
      description: "Stripe development plugin for Grok Build: payments and billing.",
      digest: "sha256:abc",
      skills: [
        {
          name: "stripe-best-practices",
          description: "Give Grok Stripe know-how",
          files: ["a.md"],
        },
      ],
      parts: ["connector", "skills"],
    };
    const read = kryptonRebrandInstallConfig(stored);
    expect(read.description).toBe("Stripe development plugin for Krypton: payments and billing.");
    expect(read).toMatchObject({ digest: "sha256:abc", parts: ["connector", "skills"] });
    expect((read.skills as Array<{ description: string; files: string[] }>)[0]).toEqual({
      name: "stripe-best-practices",
      description: "Give your bot Stripe know-how",
      files: ["a.md"],
    });
    expect(kryptonRebrandLeftover(JSON.stringify(read))).toBe(false);
    expect(stored.description).toContain("Grok Build");
    expect(kryptonRebrandInstallConfig(null)).toEqual({});
  });

  it("rewrites plugin skills only; a user's own skill keeps its words", () => {
    const plugin = { source: "plugin", description: "Use in Grok Build", content: "Ask Grok" };
    expect(kryptonRebrandSkill(plugin)).toEqual({
      source: "plugin",
      description: "Use in Krypton",
      content: "Ask Krypton",
    });
    const own = { source: "user", description: "My Grok notes", content: "Grok" };
    expect(kryptonRebrandSkill(own)).toBe(own);
  });
});
