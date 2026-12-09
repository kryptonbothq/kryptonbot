// Krypton fork, October 2026: a subscription sign-in's plan limits (5-hour and weekly windows).

import type { OAuthAuth, OAuthCredential } from "@earendil-works/pi-ai";
import type { SecretStore } from "@krypton/adapter-kit";
import type { SubscriptionUsage, SubscriptionUsageWindow } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { refreshExpiredModelCredential } from "./models/model-credential-refresh.js";
import { parseModelSecret } from "./models/model-secret.js";
import {
  ANTHROPIC_OAUTH_PROVIDER,
  CHATGPT_OAUTH_PROVIDER,
  oauthCredentialAccountId,
  terminalOAuthRefreshErrorMarker,
} from "./runtime/pi/models/pi-oauth.js";
import { fetchSubscriptionPlan } from "./subscription-plan.js";

/** What Claude Code's /usage reads for a Claude Pro/Max sign-in. */
export const CLAUDE_USAGE_ENDPOINT = "https://api.anthropic.com/api/oauth/usage";
/** What Codex CLI's /status reads for a ChatGPT sign-in. */
export const CODEX_USAGE_ENDPOINT = "https://chatgpt.com/backend-api/wham/usage";

const USAGE_TIMEOUT_MS = 5_000;
const USAGE_TTL_MS = 60_000;
const MAX_USAGE_CACHE_ENTRIES = 256;
const DAY_SECONDS = 24 * 60 * 60;
/**
 * The usage endpoint answers 429 to most callers unless they look like Claude Code; this is the
 * Claude Code version pi-ai's own Anthropic sign-in presents. Bump it together with pi-ai.
 */
const CLAUDE_USAGE_USER_AGENT = "claude-code/2.1.280";

type Windows = Pick<SubscriptionUsage, "fiveHour" | "weekly">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const usedPercent = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(100, Math.max(0, value))
    : undefined;

const isoTime = (value: unknown) => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

/** `five_hour` / `seven_day` as `{ utilization: 0..100, resets_at: ISO }`; either may be null. */
export function parseClaudeUsage(payload: unknown): Windows | undefined {
  if (!isRecord(payload)) return undefined;
  const window = (value: unknown): SubscriptionUsageWindow | null => {
    if (!isRecord(value)) return null;
    const used = usedPercent(value.utilization);
    return used === undefined ? null : { usedPercent: used, resetsAt: isoTime(value.resets_at) };
  };
  // ponytail: Anthropic dropped the 5-hour limit but still reports an open session window with a
  // constant 0 utilization for busy accounts; 0% means "no 5-hour limit", so hide it. A real
  // window at exactly 0% appears on the next refetch once it rises above 0.
  const fiveHour = window(payload.five_hour);
  return {
    fiveHour: fiveHour && fiveHour.usedPercent > 0 ? fiveHour : null,
    weekly: window(payload.seven_day),
  };
}

/**
 * `rate_limit.primary_window` / `secondary_window` as `{ used_percent, limit_window_seconds,
 * reset_at (unix seconds), reset_after_seconds }`. Each window is placed by its length, since
 * a plan can carry only one of them.
 */
export function parseCodexUsage(payload: unknown, now = Date.now()): Windows | undefined {
  if (!isRecord(payload)) return undefined;
  const limits = isRecord(payload.rate_limit) ? payload.rate_limit : {};
  const windows: Windows = { fiveHour: null, weekly: null };
  for (const [index, raw] of [limits.primary_window, limits.secondary_window].entries()) {
    if (!isRecord(raw)) continue;
    const used = usedPercent(raw.used_percent);
    if (used === undefined) continue;
    const seconds = typeof raw.limit_window_seconds === "number" ? raw.limit_window_seconds : 0;
    const slot = seconds > DAY_SECONDS || (!seconds && index === 1) ? "weekly" : "fiveHour";
    const resetsAt =
      typeof raw.reset_at === "number" && raw.reset_at > 0
        ? new Date(raw.reset_at * 1000).toISOString()
        : typeof raw.reset_after_seconds === "number" && raw.reset_after_seconds >= 0
          ? new Date(now + raw.reset_after_seconds * 1000).toISOString()
          : null;
    windows[slot] ??= { usedPercent: used, resetsAt };
  }
  return windows;
}

const result = (
  state: SubscriptionUsage["state"],
  now: number,
  windows: Windows = { fiveHour: null, weekly: null },
): SubscriptionUsage => ({ ...windows, state, checkedAt: new Date(now).toISOString() });

/** A 401, or a JSON 403 that is not about a missing scope, means the sign-in no longer works. */
async function signInRejected(response: Response): Promise<boolean> {
  if (response.status === 401) return true;
  if (response.status !== 403) return false;
  // A challenge page (HTML) or a token without the usage scope says nothing about the sign-in.
  if (!response.headers.get("content-type")?.includes("json")) return false;
  const body = await response.text().catch(() => "");
  return !/scope/i.test(body);
}

/** One provider read. Never throws, and never returns or logs the token. */
export async function fetchSubscriptionUsage(
  provider: string,
  credential: OAuthCredential,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<SubscriptionUsage> {
  const codex = provider === CHATGPT_OAUTH_PROVIDER;
  if (!codex && provider !== ANTHROPIC_OAUTH_PROVIDER) return result("unavailable", now);
  const accountId = codex ? oauthCredentialAccountId(credential) : undefined;
  if (codex && !accountId) return result("unavailable", now);
  let response: Response;
  try {
    response = await fetchImpl(codex ? CODEX_USAGE_ENDPOINT : CLAUDE_USAGE_ENDPOINT, {
      headers: {
        authorization: `Bearer ${credential.access}`,
        accept: "application/json",
        ...(codex
          ? { "chatgpt-account-id": accountId as string, originator: "krypton" }
          : { "anthropic-beta": "oauth-2025-04-20", "user-agent": CLAUDE_USAGE_USER_AGENT }),
      },
      redirect: "error",
      signal: AbortSignal.timeout(USAGE_TIMEOUT_MS),
    });
  } catch {
    return result("unavailable", now);
  }
  if (!response.ok) {
    const rejected = await signInRejected(response);
    await response.body?.cancel().catch(() => undefined);
    return result(rejected ? "expired" : "unavailable", now);
  }
  try {
    const payload: unknown = await response.json();
    const windows = codex ? parseCodexUsage(payload, now) : parseClaudeUsage(payload);
    return windows ? result("ok", now, windows) : result("unavailable", now);
  } catch {
    return result("unavailable", now);
  }
}

type StoredScope = { userId: string; spaceId: string };
type UsageOptions = {
  fetch?: typeof fetch;
  now?: () => number;
  /** Test seam for the token refresh; defaults to the provider's own. */
  oauth?: Pick<OAuthAuth, "refresh" | "toAuth">;
};

type RefreshDb = Parameters<typeof refreshExpiredModelCredential>[0];

async function loadOAuthCredential(
  prisma: Pick<PrismaClient, "secret">,
  secretStore: Pick<SecretStore, "load">,
  scope: StoredScope,
  secretId: string,
): Promise<OAuthCredential | undefined> {
  const row = await prisma.secret.findFirst({
    where: { id: secretId, userId: scope.userId, spaceId: null },
    select: { id: true, ciphertext: true },
  });
  if (!row) return undefined;
  const parsed = parseModelSecret(await secretStore.load(row.ciphertext, row.id));
  return parsed.kind === "oauth" && !parsed.reconnectRequired ? parsed.credential : undefined;
}

/**
 * Usage of one stored subscription sign-in. An expired bearer goes through the runtime's locked
 * refresh first (the same writer runs use); a refresh the provider refuses means the member has
 * to sign in again.
 */
export async function readStoredSubscriptionUsage(
  prisma: Pick<PrismaClient, "userModelCredential"> & RefreshDb,
  secretStore: Pick<SecretStore, "load" | "put" | "delete" | "isRemote">,
  scope: StoredScope,
  connection: {
    id?: string;
    provider: string;
    secretId: string;
    planTier?: string | null;
    updatedAt?: Date;
  },
  opts: UsageOptions = {},
): Promise<SubscriptionUsage> {
  const seen: { credential?: OAuthCredential } = {};
  const usage = await readUsage(prisma, secretStore, scope, connection, opts, seen);
  if (!seen.credential) return { ...usage, planTier: connection.planTier ?? null };
  const plan = await fetchSubscriptionPlan(connection.provider, seen.credential, opts.fetch);
  // A failed read keeps what was stored; updatedAt is pinned so "newest connection" is unchanged,
  // and matched, so a rename or reorder since the read is never written over.
  if (plan && plan !== connection.planTier && connection.id) {
    await prisma.userModelCredential
      .updateMany({
        where: {
          id: connection.id,
          userId: scope.userId,
          ...(connection.updatedAt ? { updatedAt: connection.updatedAt } : {}),
        },
        data: {
          planTier: plan,
          ...(connection.updatedAt ? { updatedAt: connection.updatedAt } : {}),
        },
      })
      .catch(() => undefined);
  }
  return { ...usage, planTier: plan ?? connection.planTier ?? null };
}

async function readUsage(
  prisma: RefreshDb,
  secretStore: Pick<SecretStore, "load" | "put" | "delete" | "isRemote">,
  scope: StoredScope,
  connection: { provider: string; secretId: string },
  opts: UsageOptions,
  seen: { credential?: OAuthCredential },
): Promise<SubscriptionUsage> {
  const now = opts.now ?? Date.now;
  try {
    let credential = await loadOAuthCredential(prisma, secretStore, scope, connection.secretId);
    if (!credential) return result("unavailable", now());
    if (credential.expires <= now()) {
      try {
        await refreshExpiredModelCredential(
          prisma,
          secretStore,
          scope,
          connection.secretId,
          connection.provider,
          {
            signal: AbortSignal.timeout(USAGE_TIMEOUT_MS),
            ...(opts.oauth ? { oauth: opts.oauth } : {}),
          },
        );
      } catch (error) {
        return result(terminalOAuthRefreshErrorMarker(error) ? "expired" : "unavailable", now());
      }
      credential = await loadOAuthCredential(prisma, secretStore, scope, connection.secretId);
      if (!credential || credential.expires <= now()) return result("unavailable", now());
    }
    seen.credential = credential;
    return await fetchSubscriptionUsage(connection.provider, credential, opts.fetch, now());
  } catch {
    // An unreadable secret already shows "Reconnect needed" on the row.
    return result("unavailable", now());
  }
}

/** Per-connection answers kept for a minute, so reopening Settings does not call the provider. */
export class SubscriptionUsageCache {
  private readonly entries = new Map<string, { at: number; value: Promise<SubscriptionUsage> }>();

  constructor(private readonly now: () => number = Date.now) {}

  read(key: string, load: () => Promise<SubscriptionUsage>): Promise<SubscriptionUsage> {
    const cached = this.entries.get(key);
    if (cached && this.now() - cached.at < USAGE_TTL_MS) return cached.value;
    this.entries.delete(key);
    // ponytail: insertion-order eviction; an LRU only if the cap is ever reached in practice.
    if (this.entries.size >= MAX_USAGE_CACHE_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const value = load();
    const entry = { at: this.now(), value };
    this.entries.set(key, entry);
    // A refused sign-in is not kept, so signing in again shows at once.
    void value.then((usage) => {
      if (usage.state === "expired" && this.entries.get(key) === entry) this.entries.delete(key);
    });
    return value;
  }
}
