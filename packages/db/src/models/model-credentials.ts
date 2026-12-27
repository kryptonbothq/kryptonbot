// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import {
  canonicalPiProviderId,
  OPENAI_COMPATIBLE_PROVIDER_ID,
  storedPiProviderIds,
  usableModelId,
} from "@krypton/contracts";
import type { PrismaClient } from "../database/client.js";
import { cachedRead } from "../database/read-cache.js";

export const newestCredentialOrder = [
  { updatedAt: "desc" as const },
  { createdAt: "desc" as const },
  { id: "desc" as const },
];

export const newestModelCredentialOrder = newestCredentialOrder;

/** The member's connection order: lowest priority first, then the old newest-first order. */
export const modelCredentialPriorityOrder = [
  { priority: "asc" as const },
  ...newestCredentialOrder,
];

export function modelCredentialProviderFilter(provider: string): string | { in: string[] } {
  const ids = storedPiProviderIds(provider);
  return ids.length === 1 ? provider : { in: ids };
}

type ModelCredentialScope = { userId: string; spaceId: string };

/** Check the organization of the active Space, including for a guest with a different home organization. */
export function personalModelIn({ userId, spaceId }: ModelCredentialScope, provider?: string) {
  return {
    userId,
    ...(provider !== undefined ? { provider: modelCredentialProviderFilter(provider) } : {}),
    user: {
      members: {
        some: { organization: { allowPersonalModels: true, spaces: { some: { id: spaceId } } } },
      },
    },
  };
}

/** Stores a connection's own model choice, which it keeps in every Space; roles hold the rest. */
export function saveModelPreference(
  prisma: Pick<PrismaClient, "userModelPreference">,
  scope: { userId: string },
  credentialId: string,
  modelId: string | null | undefined,
  thinkingLevel?: string | null,
) {
  const persistedModelId = usableModelId(modelId);
  return prisma.userModelPreference.upsert({
    where: { userId_credentialId: { userId: scope.userId, credentialId } },
    create: {
      userId: scope.userId,
      credentialId,
      modelId: persistedModelId,
      thinkingLevel: thinkingLevel ?? null,
    },
    update: { modelId: persistedModelId, thinkingLevel: thinkingLevel ?? null },
  });
}

function withModelPreference<
  T extends {
    credential: {
      id: string;
      userId: string;
      provider: string;
      label: string;
      secretId: string;
      createdAt: Date;
      updatedAt: Date;
      enabled?: boolean;
    };
    modelId: string | null;
    thinkingLevel: string | null;
  },
>(preference: T) {
  return {
    ...preference.credential,
    defaultModel: usableModelId(preference.modelId),
    thinkingLevel: preference.thinkingLevel,
  };
}

export function findNewestUserModelCredential(
  prisma: Pick<PrismaClient, "userModelCredential">,
  scope: ModelCredentialScope,
  provider: string,
) {
  return prisma.userModelCredential.findFirst({
    where: personalModelIn(scope, provider),
    orderBy: newestModelCredentialOrder,
  });
}

type OrderedCredential = {
  id: string;
  provider: string;
  updatedAt: Date;
  createdAt: Date;
  /** The member's order, lowest first; rows read without it rank as equals. */
  priority?: number;
  /** False when the member switched it off; rows read without it count as on. */
  enabled?: boolean;
};

/** Routing reads only connections the member has on. */
export const enabledModelCredential = { enabled: true } as const;

/** Whether a connection may serve runs: on, or read without the switch. */
export function modelCredentialEnabled(credential: { enabled?: boolean }) {
  return credential.enabled !== false;
}

type OrderedPreference<C extends OrderedCredential> = {
  modelId: string | null;
  thinkingLevel: string | null;
  updatedAt: Date;
  credential: C;
};

function compareDescendingId(left: string, right: string) {
  if (left === right) return 0;
  return left < right ? 1 : -1;
}

/** Most recently saved first. */
export function comparePreferenceOrder(
  left: { credentialId: string; updatedAt: Date },
  right: { credentialId: string; updatedAt: Date },
) {
  const updated = right.updatedAt.getTime() - left.updatedAt.getTime();
  if (updated !== 0) return updated;
  return compareDescendingId(left.credentialId, right.credentialId);
}

function compareOrderedPreference(
  left: OrderedPreference<OrderedCredential>,
  right: OrderedPreference<OrderedCredential>,
) {
  return comparePreferenceOrder(
    { credentialId: left.credential.id, updatedAt: left.updatedAt },
    { credentialId: right.credential.id, updatedAt: right.updatedAt },
  );
}

function compareCredentialOrder(left: OrderedCredential, right: OrderedCredential) {
  const priority = (left.priority ?? 0) - (right.priority ?? 0);
  if (priority !== 0) return priority;
  const updated = right.updatedAt.getTime() - left.updatedAt.getTime();
  if (updated !== 0) return updated;
  const created = right.createdAt.getTime() - left.createdAt.getTime();
  if (created !== 0) return created;
  return compareDescendingId(left.id, right.id);
}

function sameProvider(left: string, right: string) {
  return canonicalPiProviderId(left) === canonicalPiProviderId(right);
}

/**
 * Credential a save or run would use for this provider and model.
 * A pinned connection of the provider wins. Otherwise the member's priority order decides;
 * among equal priorities the preference that owns the model wins, then the most recently
 * saved preference, then the newest credential. A custom server's own model stays with the
 * connection that saved it, since another endpoint may not serve it. Unreadable secrets are not
 * skipped.
 */
export function chooseModelCredential<C extends OrderedCredential>(input: {
  provider: string;
  modelId?: string | null;
  preferences: Array<OrderedPreference<C>>;
  credentials: C[];
  /** A bot's pinned connection; ignored when it is gone or serves another provider. */
  pinnedCredentialId?: string | null;
}):
  | { source: "preference"; preference: OrderedPreference<C> }
  | { source: "credential"; credential: C }
  | null {
  const requestedModelId = usableModelId(input.modelId);
  const preferences = input.preferences
    .filter(
      (preference) =>
        sameProvider(preference.credential.provider, input.provider) &&
        modelCredentialEnabled(preference.credential),
    )
    .sort(compareOrderedPreference);
  const preferenceById = new Map<string, OrderedPreference<C>>();
  for (const preference of preferences) {
    if (!preferenceById.has(preference.credential.id))
      preferenceById.set(preference.credential.id, preference);
  }
  const pick = (credential: C) => {
    const preference = preferenceById.get(credential.id);
    return preference
      ? { source: "preference" as const, preference }
      : { source: "credential" as const, credential };
  };
  const seen = new Set<string>();
  const candidates: C[] = [];
  for (const credential of [
    ...preferences.map((preference) => preference.credential),
    ...input.credentials.filter(
      (item) => sameProvider(item.provider, input.provider) && modelCredentialEnabled(item),
    ),
  ]) {
    if (seen.has(credential.id)) continue;
    seen.add(credential.id);
    candidates.push(credential);
  }
  if (input.pinnedCredentialId) {
    const pinned = candidates.find((credential) => credential.id === input.pinnedCredentialId);
    if (pinned) return pick(pinned);
  }
  const owns = (credential: C) =>
    requestedModelId !== null && preferenceById.get(credential.id)?.modelId === requestedModelId;
  if (requestedModelId && canonicalPiProviderId(input.provider) === OPENAI_COMPATIBLE_PROVIDER_ID) {
    const owner = preferences.find((preference) => preference.modelId === requestedModelId);
    if (owner) return { source: "preference", preference: owner };
  }
  const preferenceRank = new Map(
    preferences.map((preference, index) => [preference.credential.id, index] as const),
  );
  const [chosen] = [...candidates].sort((left, right) => {
    const priority = (left.priority ?? 0) - (right.priority ?? 0);
    if (priority !== 0) return priority;
    const owned = Number(owns(right)) - Number(owns(left));
    if (owned !== 0) return owned;
    const leftRank = preferenceRank.get(left.id) ?? Number.POSITIVE_INFINITY;
    const rightRank = preferenceRank.get(right.id) ?? Number.POSITIVE_INFINITY;
    if (leftRank !== rightRank) return leftRank < rightRank ? -1 : 1;
    return compareCredentialOrder(left, right);
  });
  return chosen ? pick(chosen) : null;
}

/**
 * Krypton fork: the sibling provider of the same vendor. A ChatGPT subscription and an OpenAI API
 * key are one family, so a limit on one hands over to the other when it serves the same model.
 */
const VENDOR_SIBLINGS: Record<string, string> = {
  "openai-codex": "openai",
  openai: "openai-codex",
};

export function vendorSiblingProvider(provider: string): string | undefined {
  return VENDOR_SIBLINGS[canonicalPiProviderId(provider)];
}

/**
 * The provider's other connections, in the member's order, that take over the same model and
 * effort when `activeCredentialId` hits a usage or rate limit. Custom servers are left out:
 * each serves its own models. Krypton fork: only connections ranked after the active one (a limit
 * never moves a run up the member's Providers list), and, when `servesModel` says so, those of the
 * same vendor's sibling provider.
 */
export function failoverModelCredentials<C extends OrderedCredential>(input: {
  provider: string;
  activeCredentialId: string;
  credentials: readonly C[];
  servesModel?: (provider: string) => boolean;
}): C[] {
  if (canonicalPiProviderId(input.provider) === OPENAI_COMPATIBLE_PROVIDER_ID) return [];
  const sibling = vendorSiblingProvider(input.provider);
  const ranked = input.credentials
    .filter(
      (credential) =>
        sameProvider(credential.provider, input.provider) ||
        (sibling !== undefined &&
          sameProvider(credential.provider, sibling) &&
          input.servesModel?.(sibling) === true),
    )
    .sort(compareCredentialOrder);
  // An active connection outside the list leaves the whole list below it. A switched-off
  // connection keeps its place for the slice but never takes over.
  return ranked
    .slice(ranked.findIndex((entry) => entry.id === input.activeCredentialId) + 1)
    .filter(modelCredentialEnabled);
}

/** The provider's connections in the member's order, for a run's same-provider failover. */
export function listProviderModelCredentials(
  prisma: Pick<PrismaClient, "userModelCredential">,
  scope: ModelCredentialScope,
  provider: string,
) {
  return prisma.userModelCredential.findMany({
    where: {
      userId: scope.userId,
      provider: modelCredentialProviderFilter(provider),
      ...enabledModelCredential,
    },
    select: {
      id: true,
      provider: true,
      secretId: true,
      priority: true,
      updatedAt: true,
      createdAt: true,
    },
    orderBy: modelCredentialPriorityOrder,
  });
}

/**
 * Saves the member's connection order: the listed ids first, in that order, then any
 * connection the list left out (one added meanwhile), keeping their order.
 */
export async function reorderModelCredentials(
  prisma: Pick<PrismaClient, "$transaction">,
  scope: ModelCredentialScope,
  credentialIds: readonly string[],
) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.userModelCredential.findMany({
      where: { userId: scope.userId },
      select: { id: true, priority: true },
      orderBy: modelCredentialPriorityOrder,
    });
    const known = new Set(rows.map((row) => row.id));
    const listed = [...new Set(credentialIds)].filter((id) => known.has(id));
    const ordered = [...listed, ...rows.map((row) => row.id).filter((id) => !listed.includes(id))];
    // ponytail: a member has a handful of connections; one CASE update only if this gets hot.
    for (const [priority, id] of ordered.entries()) {
      await tx.userModelCredential.updateMany({
        where: { id, userId: scope.userId },
        data: { priority },
      });
    }
    return ordered;
  });
}

/** Each provider whose first connection changed between two orders: from the old one to the new. */
export function primaryConnectionMoves(
  before: readonly { id: string; provider: string }[],
  after: readonly { id: string; provider: string }[],
): Array<{ from: string; to: string }> {
  const firstByProvider = (list: readonly { id: string; provider: string }[]) => {
    const first = new Map<string, string>();
    for (const item of list) {
      const provider = canonicalPiProviderId(item.provider);
      if (!first.has(provider)) first.set(provider, item.id);
    }
    return first;
  };
  const old = firstByProvider(before);
  return [...firstByProvider(after)].flatMap(([provider, to]) => {
    const from = old.get(provider);
    // Custom servers each serve their own models, so a role never moves between them.
    return from && from !== to && provider !== OPENAI_COMPATIBLE_PROVIDER_ID ? [{ from, to }] : [];
  });
}

/**
 * Role primaries saved on a provider's previous first connection follow it to the new first
 * connection, so "Make primary" changes where those runs start. A primary pinned to any other
 * connection was chosen on purpose and stays. `serves` says whether the new connection can run
 * the row's model; a row it cannot run stays where it is.
 */
export async function moveRolePrimariesToConnection(
  prisma: Pick<PrismaClient, "userModelRoleChoice" | "spaceModelRoleChoice">,
  scope: ModelCredentialScope,
  move: { from: string; to: string },
  serves: (choice: { provider: string; modelId: string }) => Promise<boolean>,
) {
  const where = { userId: scope.userId, position: 0, credentialId: move.from };
  const [accountRows, spaceRows] = await Promise.all([
    prisma.userModelRoleChoice.findMany({ where }),
    prisma.spaceModelRoleChoice.findMany({ where }),
  ]);
  const sameModelOnTarget = (row: { role: string; provider: string; modelId: string }) => ({
    userId: scope.userId,
    role: row.role,
    provider: row.provider,
    modelId: row.modelId,
    credentialId: move.to,
  });
  // ponytail: a role that already lists the model on the new connection as a backup keeps its
  // order (one row per model and connection); swap the two rows if members ask for it.
  for (const row of accountRows) {
    if (!(await serves(row))) continue;
    if (await prisma.userModelRoleChoice.findFirst({ where: sameModelOnTarget(row) })) continue;
    await prisma.userModelRoleChoice.updateMany({
      where: { ...where, role: row.role },
      data: { credentialId: move.to },
    });
  }
  for (const row of spaceRows) {
    if (!(await serves(row))) continue;
    const target = { ...sameModelOnTarget(row), spaceId: row.spaceId };
    if (await prisma.spaceModelRoleChoice.findFirst({ where: target })) continue;
    await prisma.spaceModelRoleChoice.updateMany({
      where: { ...where, spaceId: row.spaceId, role: row.role },
      data: { credentialId: move.to },
    });
  }
}

/** The priority a new connection gets: after every connection the member has. */
export async function nextModelCredentialPriority(
  prisma: Pick<PrismaClient, "userModelCredential">,
  userId: string,
) {
  const last = await prisma.userModelCredential.findFirst({
    where: { userId },
    select: { priority: true },
    orderBy: { priority: "desc" },
  });
  return last ? last.priority + 1 : 0;
}

function appendCredential<C extends OrderedCredential>(
  target: C[],
  seen: Set<string>,
  credential: C,
) {
  if (seen.has(credential.id)) return;
  seen.add(credential.id);
  target.push(credential);
}

/**
 * Credentials to try when saving a main model, best first.
 * The preference that already owns the model is the only candidate.
 * Otherwise the latest preference comes first, ahead of a newer unused account.
 */
export function defaultModelCredentialCandidates<C extends OrderedCredential>(input: {
  provider: string;
  modelId?: string | null;
  preferences: Array<OrderedPreference<C>>;
  credentials: C[];
}): C[] {
  const requestedModelId = usableModelId(input.modelId);
  const preferences = input.preferences
    .filter(
      (preference) =>
        canonicalPiProviderId(preference.credential.provider) ===
          canonicalPiProviderId(input.provider) && modelCredentialEnabled(preference.credential),
    )
    .sort(compareOrderedPreference);
  const credentials = input.credentials
    .filter(
      (credential) =>
        canonicalPiProviderId(credential.provider) === canonicalPiProviderId(input.provider) &&
        modelCredentialEnabled(credential),
    )
    .sort(compareCredentialOrder);

  if (requestedModelId) {
    const seen = new Set<string>();
    const owners: C[] = [];
    for (const preference of preferences) {
      if (usableModelId(preference.modelId) !== requestedModelId) continue;
      appendCredential(owners, seen, preference.credential);
    }
    if (owners.length > 0) return owners;
  }

  const latestPreference = preferences[0]?.credential;
  const preferenceByCredentialId = new Map(
    preferences.map((preference) => [preference.credential.id, preference]),
  );
  const replacesSavedModel = (credentialId: string) => {
    const owned = usableModelId(preferenceByCredentialId.get(credentialId)?.modelId);
    return owned !== null && owned !== requestedModelId;
  };
  const seen = new Set<string>();
  const open: C[] = [];
  const replacing: C[] = [];
  const add = (credential: C) => {
    if (latestPreference && credential.id === latestPreference.id) return;
    appendCredential(replacesSavedModel(credential.id) ? replacing : open, seen, credential);
  };
  for (const preference of preferences) add(preference.credential);
  for (const credential of credentials) add(credential);

  const ordered: C[] = [];
  const picked = new Set<string>();
  if (latestPreference) appendCredential(ordered, picked, latestPreference);
  for (const credential of open) appendCredential(ordered, picked, credential);
  for (const credential of replacing) appendCredential(ordered, picked, credential);
  return ordered;
}

function credentialFromChoice<
  C extends OrderedCredential & {
    userId: string;
    label: string;
    secretId: string;
  },
>(choice: ReturnType<typeof chooseModelCredential<C>>) {
  if (!choice) return null;
  if (choice.source === "preference") return withModelPreference(choice.preference);
  return { ...choice.credential, defaultModel: null, thinkingLevel: null };
}

export async function findModelCredential(
  prisma: Pick<PrismaClient, "userModelPreference" | "userModelCredential">,
  scope: ModelCredentialScope,
  provider: string,
  modelId?: string | null,
  /** A bot's pinned connection, used first while it serves this provider. */
  pinnedCredentialId?: string | null,
) {
  const requestedModelId = usableModelId(modelId);
  return cachedRead(
    prisma,
    `findModelCredential:${scope.spaceId}:${scope.userId}:${canonicalPiProviderId(provider)}:${requestedModelId ?? ""}:${pinnedCredentialId ?? ""}`,
    async () => {
      const owner = personalModelIn(scope);
      // Krypton: a switched-off connection never runs (Settings > Providers).
      const credential = {
        provider: modelCredentialProviderFilter(provider),
        ...enabledModelCredential,
      };
      if (
        typeof prisma.userModelPreference.findMany === "function" &&
        typeof prisma.userModelCredential.findMany === "function"
      ) {
        const [preferences, credentials] = await Promise.all([
          prisma.userModelPreference.findMany({
            where: { ...owner, credential },
            include: { credential: true },
          }),
          prisma.userModelCredential.findMany({
            where: { ...owner, ...credential },
          }),
        ]);
        return credentialFromChoice(
          chooseModelCredential({
            provider,
            modelId,
            preferences,
            credentials,
            pinnedCredentialId,
          }),
        );
      }

      // When a helper or bot selects a free-form model, prefer the preference that owns
      // that modelId so runtime uses the same credential the picker advertised.
      if (requestedModelId) {
        const matching = await prisma.userModelPreference.findFirst({
          where: { ...owner, modelId: requestedModelId, credential },
          include: { credential: true },
          orderBy: [{ updatedAt: "desc" }, { credentialId: "desc" }],
        });
        if (matching) {
          return credentialFromChoice(
            chooseModelCredential({ provider, modelId, preferences: [matching], credentials: [] }),
          );
        }
      }
      const preference = await prisma.userModelPreference.findFirst({
        where: { ...owner, credential },
        include: { credential: true },
        orderBy: [{ updatedAt: "desc" }, { credentialId: "desc" }],
      });
      if (preference) {
        return credentialFromChoice(
          chooseModelCredential({ provider, modelId, preferences: [preference], credentials: [] }),
        );
      }
      // Krypton: a switched-off connection never runs (Settings > Providers).
      const newest = await prisma.userModelCredential.findFirst({
        where: { ...personalModelIn(scope, provider), ...enabledModelCredential },
        orderBy: newestModelCredentialOrder,
      });
      return credentialFromChoice(
        chooseModelCredential({
          provider,
          modelId,
          preferences: [],
          credentials: newest ? [newest] : [],
        }),
      );
    },
  );
}

/** One connection by id, with its own model; null when it is gone. */
export async function findModelCredentialById(
  prisma: Pick<PrismaClient, "userModelCredential">,
  scope: ModelCredentialScope,
  credentialId: string,
  provider?: string,
) {
  return cachedRead(
    prisma,
    `findModelCredentialById:${scope.spaceId}:${scope.userId}:${credentialId}:${provider ? canonicalPiProviderId(provider) : ""}`,
    async () => {
      const credential = await prisma.userModelCredential.findFirst({
        where: {
          id: credentialId,
          ...personalModelIn(scope, provider),
        },
        include: { userPreferences: { where: { userId: scope.userId } } },
      });
      if (!credential) return null;
      const { userPreferences, ...row } = credential;
      const preference = userPreferences[0];
      return preference
        ? withModelPreference({ ...preference, credential: row })
        : { ...row, defaultModel: null, thinkingLevel: null };
    },
  );
}

/**
 * What a bot update writes to its pinned connection: `value` undefined leaves it as it is.
 * A pin must be one of the member's connections of the bot's provider; a new provider without
 * a new pin clears it. The model and effort are never touched here.
 */
export async function resolveBotModelCredentialPin(
  prisma: Pick<PrismaClient, "userModelCredential">,
  scope: ModelCredentialScope,
  input: { requested?: string | null; provider: string | null; providerChanged: boolean },
): Promise<{ ok: true; value: string | null | undefined } | { ok: false }> {
  if (input.requested === undefined)
    return { ok: true, value: input.providerChanged ? null : undefined };
  if (input.requested === null) return { ok: true, value: null };
  if (!input.provider) return { ok: false };
  const credential = await prisma.userModelCredential.findFirst({
    where: {
      id: input.requested,
      userId: scope.userId,
      provider: modelCredentialProviderFilter(input.provider),
    },
    select: { id: true },
  });
  return credential ? { ok: true, value: credential.id } : { ok: false };
}
