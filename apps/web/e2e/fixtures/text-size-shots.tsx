// Krypton fork, October 2026: a chat with markdown, a table and code at each Settings > Text size,
// for review screenshots. ?size=small|default|large|larger, ?theme=dark. Nothing leaves the page.
import type { ProductEvent } from "@krypton/contracts";
import { normalizeTextSize } from "@krypton/ui-tokens";
import { I18nProvider } from "@lingui/react";
import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { TextSizePicker } from "../../src/components/TextSizePicker";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { getUiTextSize, setUiTextSize, subscribeUiTextSize } from "../../src/lib/ui-text-size";
import "../../src/styles.css";
import { FixtureTranscript, reduceThreadEvents } from "./thread-fixture";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light";
setUiTextSize(normalizeTextSize(params.get("size")));

const reply = [
  "Here is the plan for **next week**, with the three meetings that still need a time:",
  "",
  "1. Kickoff with Sam on Tuesday afternoon",
  "2. Design review once the mockups land",
  "3. A short retro on Friday",
  "",
  "| Meeting | Who | Length | Best slot |",
  "| --- | --- | --- | --- |",
  "| Kickoff | Sam, Dana | 45 min | Tue 14:00 |",
  "| Design review | Design team | 1 h | Wed 11:00 |",
  "| Retro | Everyone | 30 min | Fri 16:30 |",
  "",
  "I can send the invites with `calendar.invite` once you confirm:",
  "",
  "```ts",
  'await calendar.invite({ title: "Kickoff", when: "2026-11-03T14:00" });',
  "```",
].join("\n");

const snapshot = reduceThreadEvents([
  {
    type: "thread.message.created",
    payload: {
      messageId: "user-1",
      role: "user",
      blocks: [{ kind: "text", text: "Can you find time for our three meetings next week?" }],
    },
  },
  {
    type: "thread.message.created",
    payload: { messageId: "bot-1", role: "bot", blocks: [{ kind: "text", text: reply }] },
  },
  {
    type: "thread.message.created",
    payload: {
      messageId: "user-2",
      role: "user",
      blocks: [{ kind: "text", text: "Looks good, send them." }],
    },
  },
] satisfies Partial<ProductEvent>[]);

function Shot() {
  const size = useSyncExternalStore(subscribeUiTextSize, getUiTextSize);
  return (
    <FixtureTranscript
      messages={snapshot.messages}
      running={false}
      showToolActivity={false}
      header={
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <span className="text-[14px] font-medium">Text size</span>
          <TextSizePicker value={size} onChange={setUiTextSize} />
        </header>
      }
    />
  );
}

await bootstrapI18n("en");
createRoot(document.getElementById("root") as HTMLElement).render(
  <I18nProvider i18n={i18n}>
    <Shot />
  </I18nProvider>,
);
