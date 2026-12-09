import { BOT_COLOR_LIST } from "@krypton/contracts";
import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { queryClient } from "../../src/lib/query/query";
import { PeerMessagesOverlay } from "../../src/pages/settings/PeerMessagesOverlay";
import "../../src/styles.css";

// The bot-to-bot overlay over fake data; the spec answers its rpc calls (?theme=dark to flip).
if (new URLSearchParams(location.search).get("theme") === "dark") {
  document.documentElement.classList.add("dark");
}
await bootstrapI18n();
createRoot(document.getElementById("root") as HTMLElement).render(
  <I18nProvider i18n={i18n}>
    <QueryClientProvider client={queryClient}>
      <PeerMessagesOverlay
        botId="bot-chief"
        botName="Chief"
        botColor={BOT_COLOR_LIST[0]?.hex ?? "#3B82F6"}
        peerBotId="bot-presales"
        peerBotName="Presales"
        peerBotColor={BOT_COLOR_LIST[3]?.hex ?? "#10B981"}
        onClose={() => undefined}
      />
    </QueryClientProvider>
  </I18nProvider>,
);
