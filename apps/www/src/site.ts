export const SITE_NAME = "Krypton";
export const SITE_URL = import.meta.env?.PUBLIC_SITE_URL || "https://krypton.example.invalid";
export const SITE_DESCRIPTION =
  "Krypton is the open source Grok Bot alternative. Give each AI bot a job. It works on its own computer, remembers what it learns, and runs on the model you choose.";

export const STATUS_URL = "https://krypton.openstatus.dev/";
export const APP_URL = "https://app.krypton.bot";
export const GITHUB_URL = "https://github.com/kryptonbothq/kryptonbot";
export const IOS_APP_URL = "https://apps.apple.com/app/krypton-bot/id6828054375";
export const ANDROID_PLAY_URL = "https://play.google.com/store/apps/details?id=bot.krypton.app";
export const GITHUB_API_REPO = "https://api.github.com/repos/kryptonbothq/kryptonbot";
export const DOCS_URL = "https://github.com/kryptonbothq/kryptonbot/blob/main/docs/self-host.md";
export const SELF_HOST_SECRETS_URL =
  "https://github.com/kryptonbothq/kryptonbot/blob/main/docs/self-host-secrets.md";
export const SELF_HOST_RESTRICTED_URL =
  "https://github.com/kryptonbothq/kryptonbot/blob/main/docs/self-host-restricted-network.md";
export const SETUP_PROMPT_URL = "https://github.com/kryptonbothq/kryptonbot/blob/main/SETUP_PROMPT.md";
export const SELF_HOST_GUIDE_PATH = "/self-hosted-ai-agent/";
export const OPENCLAW_ALTERNATIVE_PATH = "/openclaw-alternative/";
export const CHANGELOG_URL = "https://github.com/kryptonbothq/kryptonbot/releases";
export const LATEST_RELEASE_URL = `${CHANGELOG_URL}/latest`;
export const CLOUDWISH_URL =
  "https://cloudwish.com/";
/** An https link, or null for anything else (unset, blank, http, not a URL). */
export function supportDiscordUrl(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}
/** Discord community invite, set at build time by PUBLIC_SUPPORT_DISCORD_URL. Null hides every Discord link. */
export const DISCORD_SUPPORT_URL = supportDiscordUrl(import.meta.env?.PUBLIC_SUPPORT_DISCORD_URL);
