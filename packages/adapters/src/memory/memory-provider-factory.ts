// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { DurableMemoryScope, SecretStore, SemanticMemoryProvider } from "@krypton/adapter-kit";
import type { MemoryProviderDescriptor } from "@krypton/contracts";
import { settingsFieldProblem, visibleSettingsFields } from "@krypton/core";
import type { PrismaClient } from "@krypton/db";
import { isOwnerRole, runAsSystem } from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { parseServiceBaseUrl } from "../network/local-service-endpoint.js";
import { SUPERMEMORY_PROVIDER_ID } from "../providers/memory/supermemory/supermemory-memory-provider.js";
import {
  isUnreadableAccountMemoryProvider,
  loadAccountMemoryProvider,
} from "./account-memory-provider.js";
import type { MemoryProviderDefinition } from "./memory-provider-descriptor.js";
import { knownMemoryProvider, memoryProviders } from "./memory-providers.js";

export { MemoryProviderPrivateEndpointRequiredError } from "../providers/memory/serenity/serenity-memory-provider.js";

export interface MemoryProviderConnectionInput {
  provider: string;
  settings: Record<string, string>;
  credentials: Record<string, string>;
  /** When false, providers must not probe endpoints that classify as private. */
  allowPrivateEndpoint?: boolean;
}

export interface PreparedMemoryProviderConnection {
  provider: string;
  settings: Record<string, string>;
  credentials: Record<string, string>;
}

export interface ConfiguredMemoryProvider {
  provider: SemanticMemoryProvider;
  defaultScope: DurableMemoryScope;
}

export interface MemoryProviderResolver {
  resolve(
    spaceId: string,
    options?: { retryOnFailure: boolean },
  ): Promise<ConfiguredMemoryProvider | null>;
}

function memoryProviderAdapter(provider: string): MemoryProviderDefinition {
  const adapter = knownMemoryProvider(provider);
  if (!adapter) throw new Error(`Unknown memory provider "${provider}".`);
  return adapter;
}

/** Every provider's settings form, in the order a Space picks from; the first is offered first. */
export function memoryProviderDescriptors(): MemoryProviderDescriptor[] {
  return Object.entries(memoryProviders).map(
    ([
      id,
      {
        settings: { displayName, fields },
      },
    ]) => ({
      id,
      displayName,
      fields,
    }),
  );
}

/** One line naming a saved connection, or nothing for a provider this build does not have. */
export function memoryProviderConnectionLabel(
  provider: string,
  settings: Record<string, string>,
): string | undefined {
  return knownMemoryProvider(provider)?.settings.connectionLabel(settings);
}

/**
 * Refuses settings the provider's form would not send. Settings no field names are left to the
 * provider, and so are secrets: only it knows whether a key is needed where it connects.
 */
export function assertMemoryProviderSettings(
  provider: string,
  settings: Record<string, string>,
): void {
  const { fields } = memoryProviderAdapter(provider).settings;
  for (const field of visibleSettingsFields(fields, settings)) {
    if (field.kind === "secret") continue;
    const problem = settingsFieldProblem(field, settings);
    if (!problem) continue;
    if (problem.message) throw new Error(problem.message);
    if (problem.rule === "required") throw new Error(`${field.key} is required`);
    if (problem.rule === "length") throw new Error(`${field.key} is the wrong length`);
    throw new Error(`${field.key} is not one of its choices`);
  }
}

/** The stored settings an edit carries over because no field of the form holds them. */
export function keptMemoryProviderSettings(
  provider: string,
  stored: Record<string, string>,
): Record<string, string> {
  const kept = memoryProviderAdapter(provider).settings.keptSettings ?? [];
  return Object.fromEntries(
    kept.flatMap((key) => (stored[key] === undefined ? [] : [[key, stored[key]]])),
  );
}

/** Adapters classify their settings; callers enforce the deployment trust boundary. */
export function memoryProviderRequiresPrivateEndpoint(
  provider: string,
  settings: Record<string, string>,
): boolean {
  return memoryProviderAdapter(provider).requiresPrivateEndpoint(settings);
}

/** Where a provider's stored credentials would be sent and what they could read there. */
export function memoryProviderCredentialTarget(
  provider: string,
  settings: Record<string, string>,
): string {
  return memoryProviderAdapter(provider).credentialTarget(settings);
}

/**
 * Krypton fork: the operator's bundled memory service (KRYPTON_BUNDLED_MEMORY_ENDPOINT, e.g. the
 * Supermemory relay at http://localhost:6767) stays usable while MCP_ALLOW_PRIVATE_ENDPOINT is
 * off. Only a Supermemory "local" config with that exact origin and path prefix matches; any
 * other private URL a user saves stays blocked.
 */
export function bundledMemoryEndpoint(
  provider: string,
  settings: Record<string, string>,
  configured: string | undefined = process.env.KRYPTON_BUNDLED_MEMORY_ENDPOINT,
): boolean {
  const allowedValue = configured?.trim();
  if (!allowedValue || provider !== SUPERMEMORY_PROVIDER_ID || settings.mode !== "local") {
    return false;
  }
  if (!settings.baseUrl) return false;
  try {
    const allowed = parseServiceBaseUrl(allowedValue);
    const candidate = parseServiceBaseUrl(settings.baseUrl);
    if (candidate.origin !== allowed.origin) return false;
    const prefix = allowed.pathname.replace(/\/+$/, "");
    const path = candidate.pathname.replace(/\/+$/, "");
    return path === prefix || path.startsWith(`${prefix}/`);
  } catch {
    return false;
  }
}

/**
 * Krypton fork: the bundled Supermemory holds every Space's memories and trusts localhost callers
 * without a key, so when KRYPTON_BUNDLED_MEMORY_KEY_FILE is set a connection to the bundled
 * endpoint must also carry that file's exact key. Without it, any Space owner could save the
 * bundled URL and read other Spaces' memories. Unset: the URL match alone decides.
 */
export function bundledMemoryKeyMatches(
  credentials: Record<string, string>,
  keyFile: string | undefined = process.env.KRYPTON_BUNDLED_MEMORY_KEY_FILE,
): boolean {
  const path = keyFile?.trim();
  if (!path) return true;
  let expected: Buffer;
  try {
    expected = Buffer.from(readFileSync(path, "utf8").trim());
  } catch {
    return false;
  }
  const given = Buffer.from(credentials.apiKey?.trim() ?? "");
  return (
    expected.length >= 8 && given.length === expected.length && timingSafeEqual(given, expected)
  );
}

/**
 * Run provider-specific trust classification (DNS, etc.) without credentialed probes.
 * Callers must authorize private endpoints through operator configuration before prepare/probe.
 */
export async function classifyMemoryProviderSettings(
  provider: string,
  settings: Record<string, string>,
): Promise<Record<string, string>> {
  const adapter = memoryProviderAdapter(provider);
  return adapter.classifySettings ? adapter.classifySettings(settings) : settings;
}

export async function prepareMemoryProviderConnection(
  input: MemoryProviderConnectionInput,
): Promise<PreparedMemoryProviderConnection> {
  const prepared = await memoryProviderAdapter(input.provider).prepare(
    input.settings,
    input.credentials,
    { allowPrivateEndpoint: input.allowPrivateEndpoint },
  );
  return { provider: input.provider, ...prepared };
}

export function createMemoryProvider(
  provider: string,
  settings: Record<string, string>,
  credentials: Record<string, string>,
  connectionVersion?: string,
): SemanticMemoryProvider {
  return memoryProviderAdapter(provider).create(settings, credentials, connectionVersion);
}

export function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function decodeCredentials(provider: string, plaintext: string): Record<string, string> {
  try {
    const credentials = toStringRecord(JSON.parse(plaintext));
    if (Object.keys(credentials).length > 0) return credentials;
  } catch {
    // Configurations created before the generic provider boundary stored the API key directly.
  }
  const legacyCredentials = memoryProviderAdapter(provider).decodeLegacyCredentials?.(plaintext);
  if (legacyCredentials) return legacyCredentials;
  throw new Error(`Stored credentials for memory provider "${provider}" are invalid.`);
}

/** Decrypts a Space's stored provider credentials. */
export async function loadMemoryProviderCredentials(
  secrets: Pick<SecretStore, "load">,
  provider: string,
  secret: { id: string; ciphertext: string },
): Promise<Record<string, string>> {
  return decodeCredentials(provider, await secrets.load(secret.ciphertext, secret.id));
}

/** How a Space's own connection reads, from its row. */
export function spaceMemoryConnection(
  config: {
    provider: string;
    settings: unknown;
    defaultMemoryScope: string;
    secret: { id: string; ciphertext: string };
  },
  secrets: Pick<SecretStore, "load">,
) {
  return {
    provider: config.provider,
    settings: toStringRecord(config.settings),
    defaultMemoryScope: (config.defaultMemoryScope === "shared" ? "shared" : "isolated") as
      | "isolated"
      | "shared",
    loadCredentials: () => loadMemoryProviderCredentials(secrets, config.provider, config.secret),
  };
}

type EffectiveMemoryClient = Pick<PrismaClient, "spaceMemoryConfig" | "spaceMember" | "secret">;

export interface EffectiveMemoryProvider {
  provider: string;
  settings: Record<string, string>;
  defaultMemoryScope: "isolated" | "shared";
  /** Changes when the stored connection does, so work bound to the old one stops. */
  connectionVersion: string;
  loadCredentials(): Promise<Record<string, string>>;
}

/**
 * The connection a Space's memory goes through: its own when it has one, else its owner's account
 * one. A shared Space keeps one provider for every member, the one its owner chose, as a Space's
 * own provider has always been the owner's to set.
 */
export async function findEffectiveMemoryProvider(
  prisma: EffectiveMemoryClient,
  secrets: Pick<SecretStore, "load">,
  spaceId: string,
): Promise<EffectiveMemoryProvider | null> {
  const own = await prisma.spaceMemoryConfig.findUnique({
    where: { spaceId },
  });
  if (own) {
    const inlineSecret = (own as { secret?: { id: string; ciphertext: string } }).secret;
    const secret =
      inlineSecret ??
      (await prisma.secret.findUniqueOrThrow({
        where: { id: own.secretId },
        select: { id: true, ciphertext: true },
      }));
    return {
      ...spaceMemoryConnection({ ...own, secret }, secrets),
      // Memory connection saves create a new secret ID when credentials change.
      connectionVersion: JSON.stringify([own.id, own.secretId, own.provider]),
    };
  }
  const owners = await prisma.spaceMember.findMany({
    where: { spaceId, role: { contains: "owner" } },
    orderBy: { createdAt: "asc" },
    select: { userId: true, role: true },
  });
  const ownerId = owners.find((member) => isOwnerRole(member.role))?.userId;
  if (!ownerId) return null;
  // A member's run reads the owner's record, which belongs to another user.
  const account = await runAsSystem("a Space's memory provider from its owner's account", () =>
    loadAccountMemoryProvider(prisma, secrets, ownerId),
  ).catch((error: unknown) => {
    // A record that opens but no longer reads as a connection counts as none, as Settings shows
    // it, so the owner can connect again. Any other failure is one to retry.
    if (!isUnreadableAccountMemoryProvider(error)) throw error;
    getLogger().warn("Account memory provider could not be read", {
      "error.message": error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  if (!account) return null;
  const credentials = Object.entries(account.credentials).sort(([a], [b]) => a.localeCompare(b));
  return {
    provider: account.provider,
    settings: account.settings,
    defaultMemoryScope: account.defaultMemoryScope,
    // Every save seals a new record, so the version follows the credentials, not the record.
    connectionVersion: JSON.stringify([
      "account",
      ownerId,
      account.provider,
      createHash("sha256").update(JSON.stringify(credentials)).digest("hex"),
    ]),
    loadCredentials: async () => account.credentials,
  };
}

export class SpaceMemoryProviderResolver implements MemoryProviderResolver {
  constructor(
    private readonly prisma: EffectiveMemoryClient,
    private readonly secrets: Pick<SecretStore, "load">,
  ) {}

  async resolve(
    spaceId: string,
    options?: { retryOnFailure: boolean },
  ): Promise<ConfiguredMemoryProvider | null> {
    const config = await findEffectiveMemoryProvider(this.prisma, this.secrets, spaceId);
    if (!config) return null;
    const { settings } = config;
    const bundled = bundledMemoryEndpoint(config.provider, settings);
    if (
      !bundled &&
      memoryProviderRequiresPrivateEndpoint(config.provider, settings) &&
      process.env.MCP_ALLOW_PRIVATE_ENDPOINT !== "true"
    ) {
      // Saved configurations cannot bypass an operator's current network policy.
      getLogger().warn("Semantic memory disabled: private memory endpoint not allowed");
      return null;
    }
    const adapter = memoryProviderAdapter(config.provider);
    try {
      await adapter.revalidate?.(settings);
    } catch {
      if (options?.retryOnFailure) throw new Error("Memory endpoint revalidation failed");
      getLogger().warn("Semantic memory disabled: endpoint revalidation failed");
      return null;
    }
    const credentials = await config.loadCredentials();
    if (bundled && !bundledMemoryKeyMatches(credentials)) {
      getLogger().warn("Semantic memory disabled: bundled memory key does not match");
      return null;
    }
    return {
      provider: createMemoryProvider(
        config.provider,
        settings,
        credentials,
        config.connectionVersion,
      ),
      defaultScope: config.defaultMemoryScope,
    };
  }
}
