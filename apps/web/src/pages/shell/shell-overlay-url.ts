// Modified for the Krypton fork, October 2026: Providers settings section; a Providers connection to focus.
// Modified for the Krypton fork, November 2026: keep the Sign in with GitHub return through redirects.
import type { AnalyticsScreen } from "@krypton/contracts";
import { carryPlanSelection } from "../../lib/billing/plan-selection";

const SETTINGS_SECTIONS = [
  "general",
  "organization",
  "spaces",
  "space",
  "providers", // Krypton fork hook
  "models",
  "memory",
  "voice",
  "live",
  "confirmations",
  "vault",
  "messaging",
  "wallet",
  "data", // Settings > Export & import, directly before Usage
  "usage",
  "logs", // Krypton fork hook: Settings > Logs, directly after Usage
  "computer",
  "labs",
  "billing",
  "mcp", // Krypton fork hook: Settings > MCP, after Billing
  "updates",
  "notifications", // Krypton fork hook: Settings > Notifications, the bot alerts
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The shell overlay a URL opens; the URL is its only source of truth so links and reloads keep it. */
export type ShellOverlay =
  | {
      kind: "settings";
      section: SettingsSection;
      spaceId: string | null;
      provider?: string | null;
      /** Krypton fork: the Providers connection to scroll to and highlight. */
      focusCredentialId?: string | null;
    }
  | { kind: "integrations" }
  | { kind: "skills" }
  | { kind: "templates" }
  | { kind: "import" }
  | { kind: "mcp"; serverId?: string }
  | null;

const OVERLAY_KEYS = [
  "settings",
  "space",
  "provider",
  "integrations",
  "skills",
  "templates",
  "import",
  "mcp",
  "messaging",
  "connection",
] as const;

export function isSettingsSection(value: string): value is SettingsSection {
  return (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

export function readShellOverlay(params: URLSearchParams): ShellOverlay {
  const section = params.get("settings");
  if (section !== null) {
    const resolvedSection = isSettingsSection(section) ? section : "general";
    const provider = resolvedSection === "models" ? params.get("provider") || null : null;
    const focusCredentialId = params.get("connection");
    return {
      kind: "settings",
      section: resolvedSection,
      spaceId: params.get("space") || null,
      ...(provider ? { provider } : {}),
      ...(focusCredentialId ? { focusCredentialId } : {}),
    };
  }
  if (params.has("integrations")) return { kind: "integrations" };
  if (params.has("skills")) return { kind: "skills" };
  if (params.has("templates")) return { kind: "templates" };
  if (params.has("import")) return { kind: "import" };
  if (params.has("mcp")) {
    const serverId = params.get("mcp");
    return serverId ? { kind: "mcp", serverId } : { kind: "mcp" };
  }
  // Links from before Messaging moved into settings.
  if (params.has("messaging")) return { kind: "settings", section: "messaging", spaceId: null };
  return null;
}

/** `params` with only `overlay` open; every other param is kept. */
export function withShellOverlay(params: URLSearchParams, overlay: ShellOverlay): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of OVERLAY_KEYS) next.delete(key);
  if (overlay?.kind === "settings") {
    next.set("settings", overlay.section);
    if (overlay.spaceId) next.set("space", overlay.spaceId);
    if (overlay.section === "models" && overlay.provider) {
      next.set("provider", overlay.provider);
    }
    if (overlay.focusCredentialId) next.set("connection", overlay.focusCredentialId);
  } else if (overlay?.kind === "mcp") {
    next.set("mcp", overlay.serverId ?? "");
  } else if (overlay) {
    next.set(overlay.kind, "");
  }
  return next;
}

/** A `?search` string that writes flag params bare (`?integrations`, not `?integrations=`). */
export function searchString(params: URLSearchParams): string {
  const query = params.toString().replace(/=(?=&|$)/g, "");
  return query ? `?${query}` : "";
}

/** Only the overlay params, for redirects that change the route but should keep the overlay open. */
export function shellOverlaySearch(params: URLSearchParams): string {
  const next = withShellOverlay(new URLSearchParams(), readShellOverlay(params));
  // The plan choice opens above the shell from its own link, so it survives the redirect too.
  carryPlanSelection(params, next);
  // Krypton fork hook: the Sign in with GitHub return, which Integrations finishes (without it
  // the code was dropped by the /app redirect).
  for (const key of ["github_code", "github_state", "github_error"]) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  return searchString(next);
}

/** Map an open shell overlay to its allowlisted analytics screen name. */
export function shellOverlayAnalyticsScreen(overlay: ShellOverlay): AnalyticsScreen | undefined {
  if (!overlay) return undefined;
  if (overlay.kind === "settings") {
    return overlay.section === "computer" ? "computer" : "settings";
  }
  return overlay.kind;
}
