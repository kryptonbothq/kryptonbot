// Krypton fork, October 2026: production builds have no source fallback, so every string the
// fork adds (skill catalog, Memories page, Needs you, Bot Marketplace) must be in every shipped catalog.
import { fileURLToPath } from "node:url";
import { createCompiledCatalog, getCatalogs } from "@lingui/cli/api";
import { getConfig } from "@lingui/conf";
import { expect, it } from "vitest";

const SOURCE = [
  "Skill catalog",
  "Skills",
  "Design",
  "Engineering",
  "Process",
  "Writing",
  "Support",
  "Documents",
  "Could not update skill",
  "No bundled skills",
  "Popular skills bundled with every install. Only the ones switched on reach this bot.",
  "Memories",
  "What your bots remember. Changes apply the next time a bot recalls.",
  "Show memories of",
  "Search memories",
  "Add a memory",
  "Edit",
  "Forget",
  "Forget this memory? Bots stop recalling it.",
  "Previous",
  "Next",
  "Page {page} of {totalPages}",
  "Could not forget the memory",
  "Needs you",
  "No bot is waiting on you.",
  // Resend the emailed sign-in code.
  "Resend code",
  "Resend code in {seconds}s",
  "New code sent",
  // Bot Marketplace (modal, page, onboarding) and its presets.
  "Could not send the request to Chief",
  "Sent to Chief",
  "Chief will pick the best model and effort for your connections and create this bot.",
  "Search bots",
  "Search bots, skills or apps",
  "1 bot",
  "{0} bots",
  "Show less",
  "No bots match. Ask Chief to build a custom one.",
  "Send to Chief right away",
  "Chief gets the request and creates the bot with the best model and effort.",
  "The request waits in Chief's message box so you can edit it first.",
  "Pick a bot. Chief sets it up with the best model and effort for your connections.",
  "SEO writer",
  "Writes pages that rank and convert",
  "Recruiter",
  "Sources candidates and runs hiring",
  "Bookkeeper",
  "Tracks expenses, invoices and cash",
  "Customer success",
  "Keeps customers happy and renewing",
  "Community manager",
  "Grows and moderates your community",
  "Meeting notes",
  "Preps agendas and sends recaps",
  "Competitor watch",
  "Tracks competitor launches and pricing",
  "QA tester",
  "Tests your app and reports bugs",
  "Translator",
  "Translates and localizes content",
  "Product manager",
  "Turns feedback into a clear roadmap",
  "Website builder",
  "Designs, builds and launches your website",
  "Personal assistant",
  "Plans trips, compares options and handles errands",
  "Start from a preset",
  "Previous presets",
  "More presets",
  "Custom",
  "{name} (created)",
  // Computer sleeping and waking.
  "Sleeping",
  "Opens in a few seconds",
  "Wake",
  "Waking up…",
  // Settings, Computer: Sleep when idle.
  "Sleep when idle",
  "Sleeps after {minutes} minutes without use and wakes in a few seconds when needed.",
  "Always awake: your computer keeps running between tasks.",
  "Included in Pro and Max",
  "Computers on this server never sleep.",
  "Set by an administrator for your account.",
  "Only the account owner can change this.",
  "Computer settings are unavailable right now.",
  "Could not save. Try again.",
  // Bot-to-bot overlay: what the replying bot is doing.
  "{name} is working on it",
  "{name} is working on it · {minutes}m",
  "{waiting, plural, one {# more message waiting} other {# more messages waiting}}",
  // Report a bot reply.
  "Report",
  "Report reply",
  "Reports help us improve the bots. The reply's text is not sent with your report.",
  "What's wrong with this reply?",
  "Harmful or offensive",
  "Inaccurate",
  "Other",
  "Add a note (optional)",
  "Tell us more",
  "Thanks for reporting. We'll review this reply.",
  "Could not send your report. Try again.",
  // Composer: the paste-a-screenshot shortcut (owner 2026-10-31).
  "Attach files, or paste a screenshot with {shortcut}",
  "Message {activeName} · {shortcut} pastes a screenshot",
  "Message… · {shortcut} pastes a screenshot",
  // Integrations: the MCP calls pill (krypton-mcp-calls.tsx, owner 2026-11-05).
  "Free",
  "MCP calls this month",
  "MCP calls this month: {used}, all free. Show details",
  "{used} calls, all free",
  "Catalog apps are free, with no monthly limit.",
  "Only Krypton catalog app calls count. Your own MCP servers are free.",
];

it("ships every fork string in every locale", async () => {
  const config = getConfig({ cwd: fileURLToPath(new URL("../..", import.meta.url)) });
  const [catalog] = await getCatalogs(config);
  if (!catalog) throw new Error("Missing application catalog");
  for (const locale of config.locales) {
    const { messages } = await catalog.getTranslations(locale, {
      sourceLocale: config.sourceLocale,
      fallbackLocales: config.fallbackLocales,
    });
    expect(createCompiledCatalog(locale, messages, { namespace: "json" }).errors).toEqual([]);
    const local = Object.values((await catalog.read(locale)) ?? {});
    for (const message of SOURCE) {
      const entry = local.find((row) => row.message === message);
      expect(entry?.translation, `${locale}: ${message}`).toBeTruthy();
    }
  }
});
