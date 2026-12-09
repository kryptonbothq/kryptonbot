// Krypton fork, November 2026: names subscription connections by the plan people pay for (upstream
// now reads this from the catalog; Krypton's chat provider row only has the saved credential).
import { t } from "@lingui/core/macro";

/** `auth` is how the provider connects: an onboarding option ("sign-in") or a credential kind ("oauth"). */
export function kryptonProviderDisplayName(provider: string, name: string, auth?: string): string {
  if (provider === "openai-codex") return t`ChatGPT subscription`;
  if (provider === "anthropic" && (auth === "sign-in" || auth === "oauth")) {
    return t`Claude subscription`;
  }
  return name;
}
