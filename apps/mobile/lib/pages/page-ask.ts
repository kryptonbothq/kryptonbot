// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { AiDataUse, PageDetail } from "@krypton/contracts";
import { ensureAiDataConsent } from "@krypton/core";
import { bestEffort } from "@krypton/logging/best-effort";
import { allowPromptedAiConsent, rpc } from "../api/api";
import { askPage } from "../api/api-live";
import { promptAiConsent } from "../settings/ai-consent";

const ASK_USES: AiDataUse[] = ["model", "memory"];

/**
 * A page's question to its bot, answered with the text of the bot's reply; null when there is
 * none. The question is a message in the chat, so its AI data sharing is confirmed first.
 */
export async function askPageBot(
  page: Pick<PageDetail, "id" | "botId" | "groupId">,
  text: string,
  signal: AbortSignal,
): Promise<string | null> {
  const chat = page.groupId ? { groupId: page.groupId } : page.botId ? { botId: page.botId } : null;
  if (!chat || signal.aborted) return null;
  const answer = await bestEffort(
    "page ask",
    (async () => {
      await ensureAiDataConsent({
        uses: ASK_USES,
        status: () => rpc("aiConsent/status", { ...chat, uses: ASK_USES }, { signal }),
        prompt: (recipient) => {
          signal.throwIfAborted();
          return promptAiConsent(recipient);
        },
        allow: (input) => allowPromptedAiConsent(input),
      });
      if (signal.aborted) return null;
      return askPage(page.id, text, signal);
    })(),
  );
  return answer ?? null;
}
