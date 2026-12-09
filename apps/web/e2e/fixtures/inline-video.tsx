import type { ProductEvent } from "@krypton/contracts";
import { I18nProvider } from "@lingui/react";
import { createRoot } from "react-dom/client";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import "../../src/styles.css";
import clipUrl from "../../../www/public/use-cases/ai-creative-studio-bot/media/contoso-iced-matcha-6s.webm?url";
import { FixtureTranscript, reduceThreadEvents } from "./thread-fixture";

// ponytail: Playwright Chromium has no H.264 decoder, so the fixture plays the VP9 twin.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (url.pathname !== "/rpc/artifacts/get") return realFetch(input, init);
  const bytes = new Uint8Array(await (await realFetch(clipUrl)).arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return Response.json({ json: { contentBase64: btoa(binary), mimeType: "video/webm" } });
};

const events: Partial<ProductEvent>[] = [
  {
    type: "thread.message.created",
    payload: {
      messageId: "user-1",
      role: "user",
      blocks: [{ kind: "text", text: "Make a 6 second launch clip for the iced matcha." }],
    },
  },
  {
    type: "thread.message.created",
    payload: {
      messageId: "bot-1",
      role: "bot",
      blocks: [
        { kind: "text", text: "Here is the 6 second clip." },
        {
          kind: "file",
          artifactId: "clip-1",
          name: "iced-matcha-6s.webm",
          mimeType: "video/webm",
          size: 602_112,
        },
      ],
    },
  },
];
const snapshot = reduceThreadEvents(events);
applyResolvedAppearance(
  new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light",
);

void bootstrapI18n("en").then(() => {
  createRoot(document.getElementById("root")!).render(
    <I18nProvider i18n={i18n}>
      <FixtureTranscript messages={snapshot.messages} running={false} showToolActivity={false} />
    </I18nProvider>,
  );
});
