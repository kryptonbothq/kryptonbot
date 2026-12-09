// Krypton fork, November 2026: Mailbux Management API, the second Mailbux app.
// The customer pastes a Mailbux management API token once; it is stored encrypted and never shown
// again. Bots then get management tools (domains, mailboxes, aliases, forwarding, quotas, app
// passwords) from the Mailbux gateway (infra/mailbux/management.mjs), and can create a mailbox for
// a bot and attach it as one of the member's Mailbux mailboxes.
import { KRYPTON_MAILBUX_GATEWAY_HOST } from "./krypton-mailbux.js";

const ORIGIN = `http://${KRYPTON_MAILBUX_GATEWAY_HOST}:8792`;

/** Catalog id. */
export const KRYPTON_MAILBUX_MANAGEMENT_CATALOG_ID = "mailbux-management";
/** Included on every plan. */
export const KRYPTON_MAILBUX_MANAGEMENT_PLAN = "free" as const;
/** Slug of the one MCP row a member gets for the management token. */
export const KRYPTON_MAILBUX_MANAGEMENT_SLUG = "krypton-mailbux-management";
export const KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT = `${ORIGIN}/mailbux-management/mcp`;
/** The api checks a new token here (one session fetch against Mailbux) before saving it. */
export const KRYPTON_MAILBUX_MANAGEMENT_VERIFY_URL = `${ORIGIN}/mailbux-management/verify`;
/** Where a customer creates the token (opened in a new tab). */
export const KRYPTON_MAILBUX_MANAGEMENT_DOCS_URL = "https://mailbux.com/management-api";
/** Prefix of the tool names the gateway serves; the bot sees mcp__krypton-mailbux-management__<name>. */
export const KRYPTON_MAILBUX_MANAGEMENT_TOOL_PREFIX = "mailbux_admin_";

/** The workspace's provisioned management row: exact slug and endpoint, nothing looser. */
export function kryptonMailbuxManagementRow(server: {
  slug: string;
  endpoint: string | null;
}): boolean {
  return (
    server.slug === KRYPTON_MAILBUX_MANAGEMENT_SLUG &&
    server.endpoint === KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT
  );
}

/** A Mailbux management token: 16 to 512 visible characters (the real format is Mailbux's). */
export function kryptonMailbuxManagementToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim();
  return /^[\x21-\x7e]{16,512}$/.test(token) ? token : null;
}

/** Why a connect failed; the web app shows its own text for each. */
export type KryptonMailbuxManagementError =
  | "format"
  | "auth"
  | "mailbux_plan"
  | "rate_limited"
  | "unavailable"
  | "plan";
