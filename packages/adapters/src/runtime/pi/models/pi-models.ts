// Modified for the Krypton fork, October 2026: application identity and runtime namespace.

import type { Api, Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type {
  CompatibleEndpointPreset,
  ModelCatalogEntry,
  ModelOAuthSignInMode,
  ModelRoutingField,
  ThinkingLevel,
} from "@krypton/contracts";
import {
  assertHeaderSafeApiKey,
  ConnectionSetupError,
  canonicalPiProviderId,
  DEFAULT_MODEL_CONTEXT_WINDOW,
  SIGN_IN_MODELS,
  trimEndChars,
} from "@krypton/contracts";
import {
  approvedModelCreditOffering,
  modelCreditOfferings,
} from "../../../model-credits/offerings.js";
import { cloudflareRoutingFields } from "../../../models/endpoints/cloudflare-ai-gateway.js";
import {
  COMPATIBLE_ENDPOINT_PRESETS,
  compatibleEndpointPresetsFor,
} from "../../../models/endpoints/openai-compatible-url.js";
import {
  modelProviderAllowed,
  modelProviderAllowlist,
} from "../../../models/model-provider-allowlist.js";
import { modelProviderDefinition } from "../../../models/model-provider-registry.js";
import { supplementPiModels } from "../../../pi-current-models.js";
import { MODEL_CONNECT_TIMEOUT_MS } from "../pi-runtime-limits.js";
import { maximumModelCallCost } from "../usage/pi-usage.js";
import { piBuiltinModels } from "./pi-builtin-models.js";
import { LOCAL_PROVIDER_ID, registerLocalProvider } from "./pi-local-provider.js";
import { applyPiModelCompatibility } from "./pi-model-compat.js";
import { loadProviderOAuth } from "./pi-oauth.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  probeOpenAiCompatibleModels,
  registerOpenAiCompatibleCatalog,
} from "./pi-openai-compatible-provider.js";

export type PiCatalogAuth = "api-key" | "oauth" | "both";

export type PiCatalogEntry = {
  recommended?: boolean;
  provider: string;
  providerName: string;
  subscriptionName?: string;
  subscriptionNameId?: string;
  id: string;
  label: string;
  billing: string;
  auth: PiCatalogAuth;
  oauthLabel?: string;
  authHint?: string;
  keyPlaceholder?: string;
  subscription: boolean;
  signIn?: ModelOAuthSignInMode;
  signInSetup?: ModelCatalogEntry["signInSetup"];
  reasoning?: boolean;
  thinkingLevels?: ThinkingLevel[];
  defaultCapabilities?: { images?: boolean; reasoning?: boolean; thinkingLevels?: ThinkingLevel[] };
  /** The model reads images. Left out where a connection setting decides it. */
  images?: boolean;
  /** The model card's context window and output ceiling. */
  contextWindow?: number;
  maxTokens?: number;
  placeholder?: boolean;
  /** Provider models share one pinned HTTPS models-list base URL. */
  catalogProbe?: boolean;
  routingFields?: ModelRoutingField[];
  dataRetentionControl?: true;
  endpointPresets?: CompatibleEndpointPreset[];
  live?: true;
};

/**
 * Product defaults for new connections; only exact catalog IDs are recommended. A provider
 * without one preselects its first offered model, so set one where that model is a poor start.
 * Krypton fork: each entry also carries the effort a new connection starts at, and API routers
 * start on DeepSeek V4.1 Flash in their own id spelling. Providers without an entry fall back
 * to the registry's recommendedModel.
 */
/** The OpenRouter id API routers start on. */
export const OPENROUTER_DEFAULT_MODEL_ID = "deepseek/deepseek-v4.1-flash";

const RECOMMENDED_MODELS: Readonly<Record<string, { id: string; thinking: ThinkingLevel }>> = {
  // Subscriptions and first-party keys.
  "openai-codex": { id: "gpt-6-luna", thinking: "medium" },
  openai: { id: "gpt-6-luna", thinking: "medium" },
  anthropic: { id: "claude-haiku-5-5", thinking: "low" },
  google: { id: "gemini-4-hydrogen", thinking: "medium" },
  "google-vertex": { id: "gemini-4-hydrogen", thinking: "medium" },
  xai: { id: "grok-4.7", thinking: "medium" },
  // The registry's mistral-large-latest now reasons (low to high, no "off"), so start at low.
  mistral: { id: "mistral-large-latest", thinking: "low" },
  moonshotai: { id: "kimi-k3", thinking: "high" },
  zai: { id: "glm-5.3", thinking: "high" },
  groq: { id: "openai/gpt-oss-120b", thinking: "medium" },
  minimax: { id: "MiniMax-M3", thinking: "medium" },
  "github-copilot": { id: "gpt-6-luna", thinking: "medium" },
  // API routers: DeepSeek V4.1 Flash.
  openrouter: { id: OPENROUTER_DEFAULT_MODEL_ID, thinking: "high" },
  "vercel-ai-gateway": { id: "deepseek/deepseek-v4.1-flash", thinking: "medium" },
  opencode: { id: "deepseek-v4.1-flash", thinking: "high" },
  together: { id: "deepseek-ai/DeepSeek-V4.1-Flash", thinking: "high" },
  huggingface: { id: "deepseek-ai/DeepSeek-V4.1-Flash", thinking: "high" },
  fireworks: { id: "accounts/fireworks/models/deepseek-v4p1-flash", thinking: "high" },
  // nvidia lists no DeepSeek model any more, so it keeps the registry's recommended model.
  baseten: { id: "deepseek-ai/DeepSeek-V4.1-Flash", thinking: "high" },
  "cloudflare-workers-ai": { id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017", thinking: "high" },
  // First-party DeepSeek, cloud and gateway providers, and regional or plan variants.
  deepseek: { id: "deepseek-flash", thinking: "high" },
  "cloudflare-ai-gateway": { id: "claude-haiku-5-5", thinking: "low" },
  "amazon-bedrock": { id: "amazon.nova-2-lite-v1:0", thinking: "medium" },
  cerebras: { id: "gpt-oss-120b", thinking: "medium" },
  meta: { id: "muse-spark-1.3", thinking: "medium" },
  radius: { id: "balanced", thinking: "low" },
  "ant-ling": { id: "Ling-3.2-flash", thinking: "off" },
  "kimi-coding": { id: "k3", thinking: "high" },
  "opencode-go": { id: "minimax-m3", thinking: "medium" },
  "qwen-token-plan": { id: "deepseek-v4.1-flash", thinking: "high" },
  "qwen-token-plan-cn": { id: "deepseek-v4.1-flash", thinking: "high" },
  "qwen-token-plan-individual": { id: "deepseek-v4-flash-0731", thinking: "high" },
  xiaomi: { id: "mimo-v2.6-flash", thinking: "high" },
  "xiaomi-token-plan-ams": { id: "mimo-v2.6-flash", thinking: "high" },
  "xiaomi-token-plan-cn": { id: "mimo-v2.6-flash", thinking: "high" },
  "xiaomi-token-plan-sgp": { id: "mimo-v2.6-flash", thinking: "high" },
  "zai-coding-cn": { id: "glm-5.3", thinking: "high" },
  "minimax-cn": { id: "MiniMax-M3", thinking: "medium" },
  "moonshotai-cn": { id: "kimi-k3", thinking: "high" },
};

export function isRecommendedCatalogModel(provider: string, id: string): boolean {
  const key = canonicalPiProviderId(provider);
  return (RECOMMENDED_MODELS[key]?.id ?? modelProviderDefinition(key)?.recommendedModel) === id;
}

/** The effort a new connection to this provider starts at, when the model is its recommended one. */
export function recommendedCatalogThinking(provider: string, id: string): ThinkingLevel | null {
  const key = canonicalPiProviderId(provider);
  const entry = RECOMMENDED_MODELS[key];
  if (entry?.id === id) return entry.thinking;
  // The model a subscription sign-in starts on keeps its own effort.
  const signIn = SIGN_IN_MODELS[key];
  return signIn?.id === id ? signIn.thinking : null;
}

/** Every provider with a recommended model, for tests and docs. */
export function recommendedCatalogProviders(): string[] {
  return Object.keys(RECOMMENDED_MODELS);
}

/**
 * Whether an agent run can use this model. Pickers leave the rest out so a new user cannot
 * choose a model whose every run fails; saved choices keep working and stay visible.
 */
export function catalogModelServesAgents(
  model: Pick<Model<Api>, "provider" | "id"> & {
    cost?: Pick<Model<Api>["cost"], "input" | "output">;
  },
): boolean {
  const provider = canonicalPiProviderId(model.provider);
  // OpenRouter's `:batch` variants only exist on its batch endpoint, never on chat completions.
  if (model.id.endsWith(":batch")) return false;
  // OpenCode's free tier only answers its own app; the registry prices those models at zero.
  if (provider === "opencode" && model.cost?.input === 0 && model.cost.output === 0) return false;
  return !modelProviderDefinition(provider)?.unservedModels?.includes(model.id);
}

/** Drop models agents cannot run, keeping any `provider:id` the account has already saved. */
export function offeredCatalog<T extends { provider: string; id: string }>(
  entries: readonly T[],
  saved: ReadonlySet<string> = new Set(),
): T[] {
  return entries.filter(
    (entry) => !hiddenCatalogModel(entry) || saved.has(`${entry.provider}:${entry.id}`),
  );
}

/** A bundled model priced in the registry, or a live id judged by its id alone. */
export function hiddenCatalogModel(entry: { provider: string; id: string }): boolean {
  listPiCatalog();
  const key = `${canonicalPiProviderId(entry.provider)}:${entry.id}`;
  return hiddenCatalogKeys.has(key) || !catalogModelServesAgents(entry);
}

const hiddenCatalogKeys = new Set<string>();
const pricedCatalogKeys = new Set<string>();

/** Krypton credits reserve a call's price before sending it, so they only run a model with one. */
export function creditsCanPriceModel(entry: { provider: string; id: string }): boolean {
  if (modelCreditOfferings()) return Boolean(approvedModelCreditOffering(entry.provider, entry.id));
  listPiCatalog();
  return pricedCatalogKeys.has(`${canonicalPiProviderId(entry.provider)}:${entry.id}`);
}

const catalogProbeBaseUrls = new Map<string, string>();
const catalogBaseUrls = new Map<string, Set<string>>();

const trimBaseUrl = (url: string) => trimEndChars(url.trim(), "/");

/** Whether `url` is one the model registry itself uses for this catalog provider. */
export function isCatalogProviderBaseUrl(provider: string, url: string): boolean {
  listPiCatalog();
  return catalogBaseUrls.get(canonicalPiProviderId(provider))?.has(trimBaseUrl(url)) ?? false;
}

/** Pinned models-list URL for a catalog provider, taken from the model registry. */
export function catalogProviderProbeBaseUrl(provider: string): string | null {
  listPiCatalog();
  return catalogProbeBaseUrls.get(canonicalPiProviderId(provider)) ?? null;
}

const KEY_CHECK_CANCELLED = "Could not verify the API key. Try again.";

/** Refuses only a key the provider rejects; a slow or failing provider is no reason to block saving it. */
export async function verifyCatalogProviderApiKey(
  input: { provider: string; apiKey: string },
  fetchImpl: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<void> {
  assertHeaderSafeApiKey(input.apiKey.trim());
  const provider = canonicalPiProviderId(input.provider);
  // Public catalogs cannot establish key validity, so only a provider's own check can.
  const check = modelProviderDefinition(provider)?.keyCheck;
  if (!check) return;
  const requestSignal = AbortSignal.any([
    AbortSignal.timeout(MODEL_CONNECT_TIMEOUT_MS),
    ...(signal ? [signal] : []),
  ]);
  let response: Response;
  try {
    response = await fetchImpl(check.url, {
      headers: check.headers(input.apiKey.trim()),
      redirect: "error",
      signal: requestSignal,
    });
  } catch {
    // Transport errors may contain the request's credential. Never forward them.
    if (signal?.aborted) throw new ConnectionSetupError(KEY_CHECK_CANCELLED);
    return;
  }
  const rejection = await check.rejection(response, requestSignal);
  void response.body?.cancel().catch(() => undefined);
  if (signal?.aborted) throw new ConnectionSetupError(KEY_CHECK_CANCELLED);
  if (rejection) {
    throw new ConnectionSetupError(rejection);
  }
}

/**
 * List models for a catalog provider whose registry base URL is pinned.
 * Caller-supplied URLs stay on `probeOpenAiCompatibleModels`, which still
 * rejects public hosts unless the deployment opens that gate.
 */
export async function probeCatalogProviderModels(
  input: { provider: string; apiKey: string },
  fetchImpl?: typeof fetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const baseUrl = catalogProviderProbeBaseUrl(input.provider);
  if (!baseUrl) throw new ConnectionSetupError("This provider cannot be tested without saving.");
  await verifyCatalogProviderApiKey(input, fetchImpl, signal);
  return probeOpenAiCompatibleModels({ baseUrl, apiKey: input.apiKey }, fetchImpl, signal, {
    allowPublic: true,
    catalogProbe: true,
  });
}

/** Wire protocols whose registry base URL also serves GET {base}/models. */
const CATALOG_PROBE_APIS = new Set(["openai-completions", "openai-responses"]);

function pinnedCatalogProbeBaseUrl(
  providerId: string,
  models: ReadonlyArray<{ api: string; baseUrl?: string }>,
): string | null {
  if (providerId === OPENAI_COMPATIBLE_PROVIDER_ID || providerId === LOCAL_PROVIDER_ID) {
    return null;
  }
  const urls = new Set<string>();
  for (const model of models) {
    if (!CATALOG_PROBE_APIS.has(model.api) || !model.baseUrl) continue;
    const trimmed = model.baseUrl.replace(/\/+$/, "");
    // Account-scoped templates such as {CLOUDFLARE_ACCOUNT_ID} are not probe URLs.
    if (trimmed.includes("{") || trimmed.includes("}")) return null;
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" || url.username || url.password) return null;
    urls.add(trimmed);
  }
  if (urls.size !== 1) return null;
  return [...urls][0] ?? null;
}

export function listPiCatalog(): PiCatalogEntry[] {
  cachedCatalog ??= buildPiCatalog();
  const allowlist = modelProviderAllowlist();
  if (allowlist === null) return cachedCatalog;
  // Built once per distinct list, not once per call: the catalog filters run per entry.
  const key = process.env.KRYPTON_MODEL_PROVIDER_ALLOWLIST?.trim() ?? "";
  if (filteredCatalogKey === key) return filteredCatalogEntries ?? cachedCatalog;
  const entries = cachedCatalog.flatMap((entry) => {
    if (!modelProviderAllowed(allowlist, entry.provider)) return [];
    return entry.endpointPresets
      ? [{ ...entry, endpointPresets: compatibleEndpointPresetsFor(allowlist) }]
      : [entry];
  });
  filteredCatalogKey = key;
  filteredCatalogEntries = entries;
  return entries;
}

let filteredCatalogKey: string | undefined;
let filteredCatalogEntries: PiCatalogEntry[] | undefined;

let cachedCatalog: PiCatalogEntry[] | undefined;

function buildPiCatalog(): PiCatalogEntry[] {
  catalogProbeBaseUrls.clear();
  catalogBaseUrls.clear();
  hiddenCatalogKeys.clear();
  pricedCatalogKeys.clear();
  const models = registerOpenAiCompatibleCatalog(
    registerLocalProvider(applyPiModelCompatibility(supplementPiModels(piBuiltinModels()))),
  );
  const entries: PiCatalogEntry[] = [];
  for (const provider of models.getProviders()) {
    const definition = modelProviderDefinition(provider.id);
    const providerName = definition?.displayName ?? provider.name;
    const apiKey = Boolean(provider.auth.apiKey);
    const oauthAuth = loadProviderOAuth(provider.id);
    const oauth = Boolean(oauthAuth);
    const auth: PiCatalogAuth = apiKey && oauth ? "both" : oauth ? "oauth" : "api-key";
    const signInMeta = definition?.signIn;
    const oauthLabel = signInMeta?.loginLabel ?? oauthAuth?.loginLabel ?? oauthAuth?.name;
    const subscription = Boolean(oauthAuth?.isSubscription);
    const billing = catalogBilling(provider.id, providerName, {
      apiKey,
      oauth,
    });
    const providerModels = provider.getModels();
    const probeBaseUrl = pinnedCatalogProbeBaseUrl(provider.id, providerModels);
    if (probeBaseUrl) catalogProbeBaseUrls.set(provider.id, probeBaseUrl);
    catalogBaseUrls.set(
      provider.id,
      new Set(
        providerModels.flatMap((model) => (model.baseUrl ? [trimBaseUrl(model.baseUrl)] : [])),
      ),
    );
    const modelIds = providerModels.map((model) => model.id);
    const routingFields = definition?.routingFields ?? cloudflareRoutingFields(provider.id);
    for (const model of providerModels) {
      if (!catalogModelServesAgents(model)) hiddenCatalogKeys.add(`${provider.id}:${model.id}`);
      if (maximumModelCallCost(model.cost, 0, 0) !== undefined)
        pricedCatalogKeys.add(`${provider.id}:${model.id}`);
      const thinkingLevels = getSupportedThinkingLevels(model) as ThinkingLevel[];
      entries.push({
        provider: provider.id,
        providerName,
        subscriptionName: definition?.subscriptionName,
        subscriptionNameId: definition?.subscriptionNameId,
        id: model.id,
        recommended: isRecommendedCatalogModel(provider.id, model.id),
        label: catalogModelLabel(model.id, model.name, modelIds),
        billing,
        auth,
        oauthLabel,
        authHint:
          provider.id === OPENAI_COMPATIBLE_PROVIDER_ID ? "Custom server" : signInMeta?.hint,
        ...(definition?.keyPlaceholder ? { keyPlaceholder: definition.keyPlaceholder } : {}),
        subscription,
        signIn: signInMeta?.mode,
        signInSetup: signInMeta?.setup,
        reasoning: Boolean(model.reasoning),
        thinkingLevels,
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        // Compatibility metadata does not prove a model is served by a user's
        // endpoint. Keep each custom connection scoped to its entered model ID.
        // Its image support is the connection's own setting, not the catalog's.
        ...(provider.id === OPENAI_COMPATIBLE_PROVIDER_ID
          ? { placeholder: true, endpointPresets: COMPATIBLE_ENDPOINT_PRESETS }
          : {
              images: model.input.includes("image"),
              contextWindow: model.contextWindow,
              maxTokens: model.maxTokens,
            }),
        ...(probeBaseUrl ? { catalogProbe: true } : {}),
        ...(routingFields ? { routingFields } : {}),
        ...(definition?.dataRetentionControl ? { dataRetentionControl: true as const } : {}),
      });
    }
  }

  const envDefaultModel = process.env.PI_DEFAULT_MODEL?.trim();
  const envDefaultProvider = process.env.PI_DEFAULT_PROVIDER?.trim() || "openrouter";
  if (
    envDefaultProvider === "openrouter" &&
    envDefaultModel &&
    !models.getModel("openrouter", envDefaultModel)
  ) {
    entries.unshift({
      provider: "openrouter",
      providerName: "OpenRouter",
      id: envDefaultModel,
      label: catalogModelLabel(envDefaultModel),
      billing: `Configured via PI_DEFAULT_MODEL (${envDefaultModel}).`,
      auth: "api-key",
      subscription: false,
      reasoning: true,
      thinkingLevels: ["off", "minimal", "low", "medium", "high"],
      contextWindow: DEFAULT_MODEL_CONTEXT_WINDOW,
      live: true,
      ...(modelProviderDefinition("openrouter")?.dataRetentionControl
        ? { dataRetentionControl: true as const }
        : {}),
    });
  }

  return entries;
}

/**
 * Trailing upstream "latest" marker: "Claude Opus 4.5 (latest)", "Gemini Flash Latest",
 * "foo-latest", or an alias parenthetical like "Qwen Max Latest (Qwen3.8 Max)".
 */
const LATEST_MARKER = /\blatest\b\s*(?:\)\s*)?(?:\([^)]*\)\s*)?$/i;

/** Where the marker starts, with the spaces, brackets and dashes before it, or -1. */
function latestMarkerStart(label: string): number {
  const match = LATEST_MARKER.exec(label);
  if (!match) return -1;
  let start = match.index;
  while (start > 0 && /[\s(/-]/.test(label[start - 1]!)) start--;
  return start;
}

/**
 * Upstream marks auto-updating alias ids with a trailing "latest". That is an alias marker, not a
 * recency claim, so it lands on families like Claude Opus 4.5 while the actually newest models
 * (Claude Opus 5, Claude Fable 5) carry no marker at all. Read straight off a picker it says the
 * opposite of the truth, so state what the id really does instead.
 *
 * Likewise, when an undated rolling model id (with no dated snapshot sibling) carries a trailing
 * snapshot date in its bundled display name (e.g. `deepseek-v4.1-flash` labeled
 * `DeepSeek V4.1 Flash 1017`), the provider can advance the model behind that id in place while
 * the bundled date stays stale. Strip that trailing date unless the id itself pins it or sits
 * beside a dated sibling.
 */
export function catalogModelLabel(
  id: string,
  name?: string,
  providerModelIds: readonly string[] = [],
): string {
  const label = name || id;
  const marker = latestMarkerStart(label);
  if (marker >= 0) {
    const base = label.slice(0, marker).trim();
    if (!base) return label;
    return isAliasModelId(id, providerModelIds) ? `${base} (auto-updates)` : base;
  }
  const snapshot = trailingSnapshotDate(label);
  if (
    snapshot &&
    !idHasSnapshotDate(id, snapshot.digits) &&
    !isAliasModelId(id, providerModelIds)
  ) {
    return label.slice(0, snapshot.start);
  }
  return label;
}

/** Trailing 4-, 6-, or 8-digit snapshot date token preceded by whitespace and a non-empty base. */
function trailingSnapshotDate(label: string): { start: number; digits: string } | undefined {
  let end = label.length;
  while (end > 0 && /\s/.test(label[end - 1]!)) end--;
  let digitStart = end;
  while (digitStart > 0 && /[0-9]/.test(label[digitStart - 1]!)) digitStart--;
  const digitLen = end - digitStart;
  if (digitLen !== 4 && digitLen !== 6 && digitLen !== 8) return undefined;
  if (digitStart === 0 || !/\s/.test(label[digitStart - 1]!)) return undefined;
  let baseEnd = digitStart;
  while (baseEnd > 0 && /\s/.test(label[baseEnd - 1]!)) baseEnd--;
  if (baseEnd === 0) return undefined;
  return { start: baseEnd, digits: label.slice(digitStart, end) };
}

function idHasSnapshotDate(id: string, digits: string): boolean {
  let idx = id.indexOf(digits);
  while (idx !== -1) {
    const beforeOk = idx === 0 || !/[0-9]/.test(id[idx - 1]!);
    const afterIdx = idx + digits.length;
    const afterOk = afterIdx === id.length || !/[0-9]/.test(id[afterIdx]!);
    if (beforeOk && afterOk) return true;
    idx = id.indexOf(digits, idx + 1);
  }
  return false;
}

/**
 * An alias id either ends in `latest` or is the undated prefix of a dated sibling. The suffix has
 * to be a bare date of 4-8 digits (`-2508`, `-260401`, `-20251001`). A variant like `-preview` or
 * `-fast` is its own pinned model, not a snapshot of this one.
 */
function isAliasModelId(id: string, providerModelIds: readonly string[]): boolean {
  if (/[-/]latest$/i.test(id)) return true;
  return providerModelIds.some(
    (other) => other.startsWith(`${id}-`) && /^\d{4,8}$/.test(other.slice(id.length + 1)),
  );
}

function catalogBilling(
  providerId: string,
  name: string,
  opts: { apiKey: boolean; oauth: boolean },
) {
  const signInMeta = modelProviderDefinition(providerId)?.signIn;
  if (signInMeta) return signInMeta.billing;
  if (providerId === LOCAL_PROVIDER_ID) {
    return "Runs on infrastructure configured by the server operator. No model charges from Krypton.";
  }
  if (providerId === OPENAI_COMPATIBLE_PROVIDER_ID) {
    return "Runs on a URL you control. Krypton does not pay for model usage.";
  }
  if (opts.oauth && !opts.apiKey) {
    return `${name} subscription login is not in the Krypton UI yet. Skip if this deployment already has credentials.`;
  }
  if (opts.apiKey) {
    return `Uses your ${name} API key. Krypton does not pay for model usage.`;
  }
  return `Uses your ${name} key. Krypton does not pay for model usage.`;
}

export const scriptedCatalogEntry: PiCatalogEntry = {
  provider: "scripted",
  providerName: "Scripted",
  id: "scripted",
  label: "Scripted runtime (local verification)",
  billing: "No model charges. Deterministic fixture for tests.",
  auth: "api-key",
  subscription: false,
};
