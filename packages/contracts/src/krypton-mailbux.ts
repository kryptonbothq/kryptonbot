// Krypton fork, October 2026: Mailbux, Krypton's own business mail service, over JMAP (RFC 8620,
// RFC 8621) with a Mailbux app password. Served by the Mailbux gateway (infra/mailbux/, run with
// infra/compose/docker-compose.mailbux.yml); no OAuth client is involved. A member may connect
// several mailboxes; they share one MCP row and one encrypted secret.

/** Internal host of the Mailbux gateway (its compose service name). */
export const KRYPTON_MAILBUX_GATEWAY_HOST = "krypton-mailbux-gateway";
const KRYPTON_MAILBUX_ORIGIN = `http://${KRYPTON_MAILBUX_GATEWAY_HOST}:8792`;

/** Catalog id. */
export const KRYPTON_MAILBUX_CATALOG_ID = "mailbux";
/** Included on every plan. */
export const KRYPTON_MAILBUX_PLAN = "free" as const;
/** Slug of the one MCP row a workspace gets for all its Mailbux mailboxes. */
export const KRYPTON_MAILBUX_SLUG = "krypton-mailbux";
export const KRYPTON_MAILBUX_ENDPOINT = `${KRYPTON_MAILBUX_ORIGIN}/mailbux/mcp`;
/**
 * A pre-2026-11-02 Mailbux row of a workspace with several members (migration
 * 20261113970000_krypton_mcp_member_isolation): it mixes members' mailboxes, so it is off and
 * serves no one; members remove a mailbox from it, or re-add it to move it to their own row.
 */
export const KRYPTON_MAILBUX_LEGACY_SLUG = "krypton-mailbux-legacy";
/** The api checks a new app password here (a JMAP session fetch) before saving it. */
export const KRYPTON_MAILBUX_VERIFY_URL = `${KRYPTON_MAILBUX_ORIGIN}/mailbux/verify`;
/** Mailboxes one workspace can connect. */
export const KRYPTON_MAILBUX_MAX_ACCOUNTS = 10;
/** Where a customer without a mailbox signs up (opened in a new tab). */
export const KRYPTON_MAILBUX_SIGNUP_URL = "https://mailbux.com";

/** The workspace's provisioned Mailbux row: exact slug and endpoint, nothing looser. */
export function kryptonMailbuxRow(server: { slug: string; endpoint: string | null }): boolean {
  return server.slug === KRYPTON_MAILBUX_SLUG && server.endpoint === KRYPTON_MAILBUX_ENDPOINT;
}

/** A pooled pre-2026-11-02 row (see KRYPTON_MAILBUX_LEGACY_SLUG). */
export function kryptonMailbuxLegacyRow(server: {
  slug: string;
  endpoint: string | null;
}): boolean {
  return (
    server.slug === KRYPTON_MAILBUX_LEGACY_SLUG && server.endpoint === KRYPTON_MAILBUX_ENDPOINT
  );
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

/** A mailbox address (Mailbux hosts custom domains), lower-cased; null when it is not one. */
export function kryptonMailbuxAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  return address.length <= 254 && EMAIL.test(address) ? address : null;
}

/** A Mailbux app password: 8 to 256 visible characters, no spaces or control characters. */
export function kryptonMailbuxAppPassword(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const password = value.trim();
  return /^[\x21-\x7e]{8,256}$/.test(password) ? password : null;
}

/** Why a connect failed; the web app shows its own text for each. */
export type KryptonMailbuxLoginError =
  | "format"
  | "auth"
  | "no_mail"
  | "limit"
  | "rate_limited"
  | "unavailable"
  | "plan";
