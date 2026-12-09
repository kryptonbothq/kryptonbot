// Krypton fork, October 2026: the "Provider" row in the chat's quick settings, right after Model.
// It names the connection this chat runs on now (the same one the limits section reads) and opens
// Settings, Providers with that row highlighted, like "See all". Hidden when it is not known.

import { connectionDisplayName } from "@krypton/contracts";
import type { ChatLimits } from "@krypton/core";
import { useLingui } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";
import { kryptonProviderDisplayName } from "../lib/models/krypton-provider-name";
import type { ModelCredential } from "../lib/models/model-auth";

/** The provider's display name for "Limits are managed by …" and the Provider row. */
export const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  "openai-codex": "ChatGPT",
  openrouter: "OpenRouter",
  google: "Google",
  mistral: "Mistral",
  groq: "Groq",
  deepseek: "DeepSeek",
  xai: "xAI",
};

/** The Providers row to highlight for this chat: the connection it runs on. */
export function providerFocusId(
  _limits: ChatLimits | null | undefined,
  credential: ModelCredential | undefined,
): string | null {
  return credential?.id ?? null;
}

export function ChatProviderRow({
  limits,
  credential,
  onOpen,
}: {
  limits: ChatLimits | null | undefined;
  credential: ModelCredential | undefined;
  onOpen: (focusId: string) => void;
}) {
  const { t } = useLingui();
  if (!limits || !credential) return null;
  const name = connectionDisplayName(
    credential,
    kryptonProviderDisplayName(
      credential.provider,
      PROVIDER_NAMES[credential.provider] ?? credential.provider,
      credential.authKind,
    ),
    [PROVIDER_NAMES[credential.provider] ?? credential.provider],
  );
  const focusId = providerFocusId(limits, credential);
  if (!focusId) return null;
  return (
    <button
      type="button"
      data-testid="chat-provider-row"
      aria-label={t`Open Providers: ${name}`}
      title={name}
      onClick={() => onOpen(focusId)}
      className="group flex min-h-10 w-full items-center justify-between gap-3 rounded-md text-start text-body-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span className="text-body-sm text-muted-foreground">{t`Provider`}</span>
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className="grid size-5 shrink-0 place-items-center rounded-md bg-muted text-caption font-medium text-muted-foreground uppercase"
        >
          {name.trim().charAt(0)}
        </span>
        <span className="truncate">{name}</span>
        <ExternalLink
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground motion-reduce:transition-none rtl:-scale-x-100"
        />
      </span>
    </button>
  );
}
