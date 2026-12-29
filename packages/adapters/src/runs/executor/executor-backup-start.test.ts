// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import type { AgentRunRequest } from "@krypton/adapter-kit";
import { SecretStoreUnavailableError } from "@krypton/adapter-kit";
import { deferred } from "@krypton/core/test-async";
import { moveRolePrimariesToConnection, primaryConnectionMoves } from "@krypton/db";
import { createLogger, createTestSink, getLogger, installLogger } from "@krypton/logging";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withModelRoles } from "../../models/model-roles.test-support.js";
import { serializeModelSecret } from "../../models/model-secret.js";
import { OAUTH_RECONNECT_REQUIRED_ERROR } from "../../runtime/pi/models/pi-oauth.js";
import { promptVersion } from "../assembly/prompt-version.js";
import { isTerminalModelSetupError } from "../turn/run-model.js";
import { createRunExecutor } from "./executor.js";
import { executorDeps, fakeRuntime } from "./executor.test-support.js";

vi.mock("../../models/credits/model-credit-observer.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hostedModelCreditObserver: async () => ({}),
}));

vi.mock("../../computers/computer-lifecycle.js", async (importOriginal) =>
  (await import("./executor.test-support.js")).fakeComputerLifecycle(importOriginal, {
    fenced: ["screen"],
    renewComputerExecutionLease: async () => true,
  }),
);

const USER_ID = "user-1";
const PRIMARY = { provider: "openai-codex", modelId: "gpt-6-luna" };
const BACKUP = { provider: "openrouter", modelId: "openai/gpt-4o" };
const stamp = new Date("2026-08-30T00:00:00.000Z");

type Credential = {
  id: string;
  userId: string;
  provider: string;
  label: string;
  secretId: string;
  supportsImages: boolean;
  priority: number;
  createdAt: Date;
  updatedAt: Date;
};
type ProviderFilter = string | { in: string[] };

const matchesProvider = (filter: ProviderFilter | undefined, provider: string) =>
  filter === undefined ||
  (typeof filter === "string" ? filter === provider : filter.in.includes(provider));

function connection(
  provider: string,
  secretId: string,
  id = `credential-${provider}`,
  priority = 0,
): Credential {
  return {
    id,
    userId: USER_ID,
    provider,
    label: provider,
    secretId,
    supportsImages: false,
    priority,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

const plaintexts: Record<string, string> = {
  "secret-primary": serializeModelSecret({
    kind: "oauth",
    credential: { type: "oauth", access: "fake-access", refresh: "fake-refresh", expires: 1 },
  }),
  "secret-backup": serializeModelSecret({ kind: "api_key", key: "fake-backup-key" }),
  "secret-retired": serializeModelSecret({ kind: "oauth", reconnectRequired: true }),
  "secret-key": serializeModelSecret({ kind: "api_key", key: "fake-codex-key" }),
  "secret-second": serializeModelSecret({
    kind: "oauth",
    credential: {
      type: "oauth",
      access: "second-access",
      refresh: "second-refresh",
      expires: Date.now() + 3_600_000,
    },
  }),
};

/**
 * Runs one unpinned turn for a member whose main model is PRIMARY with BACKUP after it.
 * `primaryConnected` keeps PRIMARY's connection; `backupConnected` keeps BACKUP's.
 */
type RoleRow = {
  userId: string;
  role: string;
  position: number;
  thinkingLevel: string | null;
  provider: string;
  modelId: string;
  credentialId?: string | null;
};

async function runTurn({
  primaryConnected,
  backupConnected = true,
  credentials,
  withBackupRole = true,
  roles,
  respond,
  pinned,
  creditPrimary = false,
  delayVersion = false,
}: {
  /** Pins the run to this model, as a routine does. */
  pinned?: { provider: string; modelId: string };
  primaryConnected: boolean;
  backupConnected?: boolean;
  /** Replaces the connections built from the flags above. */
  credentials?: Credential[];
  withBackupRole?: boolean;
  /** Replaces the main role rows built from the flags above. */
  roles?: RoleRow[];
  /** What the model runtime does with the request; by default it answers at once. */
  respond?: (next: AgentRunRequest) => Promise<void>;
  creditPrimary?: boolean;
  delayVersion?: boolean;
}) {
  if (creditPrimary)
    vi.stubEnv(
      "MODEL_CREDIT_OFFERINGS",
      JSON.stringify({
        defaultOfferingId: "approved",
        offerings: [
          {
            id: "approved",
            connectionId: "missing-operator-key",
            provider: BACKUP.provider,
            modelId: BACKUP.modelId,
            price: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
          },
        ],
      }),
    );
  const run: Record<string, unknown> = {
    id: "run-1",
    botId: "bot-1",
    threadId: "thread-1",
    taskId: "task-1",
    spaceId: "space-1",
    userId: USER_ID,
    status: "queued",
    createdAt: new Date(),
    trigger: "user",
    leaseFence: 0,
    ...(pinned
      ? { modelPinned: true, modelProvider: pinned.provider, modelId: pinned.modelId }
      : {}),
  };
  const state = {
    credentials: credentials ?? [
      ...(primaryConnected ? [connection(PRIMARY.provider, "secret-primary")] : []),
      ...(backupConnected ? [connection(BACKUP.provider, "secret-backup")] : []),
    ],
    secrets: Object.keys(plaintexts).map((id) => ({
      id,
      userId: USER_ID,
      spaceId: null,
      kind: "model",
      ciphertext: `cipher-${id}`,
    })),
  };
  const credentialsFor = (where: { userId?: string; provider?: ProviderFilter }) =>
    state.credentials.filter(
      (row) => row.userId === where.userId && matchesProvider(where.provider, row.provider),
    );
  const usage: Array<Record<string, unknown>> = [];
  const tx = {
    usageRecord: {
      createMany: vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
        usage.push(...data);
        return { count: data.length };
      }),
    },
    billingEntry: { findUnique: vi.fn(async () => null) },
    computer: { updateMany: vi.fn(async () => ({ count: 1 })) },
    attempt: { update: vi.fn() },
    run: { updateMany: vi.fn(async () => ({ count: 1 })) },
    userModelCredential: {
      findFirst: vi.fn(
        async (args: { where: { id: string } }) =>
          state.credentials.find((row) => row.id === args.where.id) ?? null,
      ),
      delete: vi.fn(async (args: { where: { id: string } }) => {
        const index = state.credentials.findIndex((row) => row.id === args.where.id);
        return index < 0 ? null : state.credentials.splice(index, 1)[0];
      }),
      count: vi.fn(async () => 0),
    },
    userVoiceCredential: { count: vi.fn(async () => 0) },
    $executeRaw: vi.fn(async () => 0),
    secret: {
      findFirst: vi.fn(
        async (args: { where: { id: string } }) =>
          state.secrets.find((row) => row.id === args.where.id) ?? null,
      ),
      findUnique: vi.fn(
        async (args: { where: { id: string } }) =>
          state.secrets.find((row) => row.id === args.where.id) ?? null,
      ),
      deleteMany: vi.fn(async (args: { where: { id: string } }) => {
        state.secrets = state.secrets.filter((row) => row.id !== args.where.id);
        return { count: 1 };
      }),
      update: vi.fn(async () => null),
    },
  };
  const gate = deferred();
  let request: AgentRunRequest | undefined;
  const runtimeRun = vi.fn(async function* (next: AgentRunRequest) {
    request = next;
    next.onResponseStage?.("model_request");
    gate.resolve();
    await respond?.(next);
    yield { type: "done" as const, text: "Done" };
  });
  const prisma = withModelRoles(
    {
      $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
      user: { findUnique: vi.fn(async () => null) },
      space: {
        findFirst: vi.fn(async () => ({
          organizationId: "organization-1",
          organization: {
            allowPersonalPlugins: true,
            members: [{ id: "member-1" }],
            modelCredits: { mode: "credits", balanceMicros: 5_000_000n },
          },
        })),
        findUnique: vi.fn(async () => ({
          organizationId: "organization-1",
          organization: {
            allowPersonalPlugins: true,
            members: [{ id: "member-1" }],
            modelCredits: { mode: "credits", balanceMicros: 5_000_000n, byokFreeUntil: null },
            billing: null,
          },
        })),
      },
      spaceMember: {
        findUnique: async () => ({
          id: "member-1",
          member: {
            role: creditPrimary ? "owner" : "member",
            organization: {
              modelCredits: {
                mode: "credits",
                balanceMicros: creditPrimary ? 1_000_000n : 5_000_000n,
                byokFreeUntil: null,
              },
              billing: null,
            },
          },
        }),
      },
      run: {
        findUnique: vi.fn(async () => ({ ...run })),
        findUniqueOrThrow: vi.fn(async (args?: { select?: { prompt?: boolean } }) =>
          args?.select?.prompt ? { id: "task-1", prompt: "hello" } : { ...run },
        ),
        findFirst: vi.fn(async () => ({
          bot: { notifyOnFinish: false },
          thread: { groupId: null },
        })),
        updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          if (delayVersion && data.promptVersion) await gate.promise;
          Object.assign(run, data);
          return { count: 1 };
        }),
      },
      chatGroup: { findMany: vi.fn(async () => []) },
      bot: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: "bot-1",
          name: "Assistant",
          title: "Assistant",
          description: "Test assistant",
          modelProvider: null,
          modelId: null,
          thinkingLevel: null,
          computerId: "computer-1",
          computerSwitching: false,
          memoryScope: null,
          computer: { id: "computer-1", scope: "dedicated" },
        })),
        findMany: vi.fn(async () => []),
      },
      attempt: {
        create: vi.fn(async () => ({ id: "attempt-1" })),
        findMany: vi.fn(async () => []),
        update: vi.fn(),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      thread: {
        findUniqueOrThrow: vi.fn(async () => ({
          id: "thread-1",
          groupId: null,
          historyCompactionSummary: null,
          historyCompactedUpToSeq: null,
          nextMessageSeq: 2,
        })),
      },
      steeringMessage: {
        findMany: vi.fn(async () => []),
      },
      message: {
        findMany: vi.fn(async () => []),
        findUnique: vi.fn(async () => null),
        findFirst: vi.fn(async () => null),
      },

      computer: { updateMany: vi.fn(async () => ({ count: 1 })) },
      connection: { findMany: vi.fn(async () => []) },
      userModelPreference: {
        findMany: vi.fn(async () => []),
        findFirst: vi.fn(async () => null),
      },
      userModelCredential: {
        findUnique: vi.fn(async () => null),
        findMany: vi.fn(
          async ({ where }: { where: { userId?: string; provider?: ProviderFilter } }) =>
            credentialsFor(where),
        ),
        findFirst: vi.fn(
          async ({
            where,
          }: {
            where: { id?: string; userId: string; provider?: ProviderFilter };
          }) => {
            const credential = credentialsFor(where).find(
              (row) => !where.id || row.id === where.id,
            );
            return credential ? { ...credential, userPreferences: [] } : null;
          },
        ),
      },
      secret: {
        findMany: vi.fn(async () => []),
        findFirst: vi.fn(
          async (args: { where: { id: string } }) =>
            state.secrets.find((row) => row.id === args.where.id) ?? null,
        ),
      },
      deploymentSettings: { findUnique: vi.fn(async () => null) },
      member: { findUnique: vi.fn(async () => ({ role: "owner" })) },
      billingAccount: { findUnique: vi.fn(async () => null) },
      modelCreditAccount: {
        upsert: vi.fn(async () => ({ mode: "credits", balanceMicros: 1_000_000n })),
        findUnique: vi.fn(async () => ({ mode: "credits" })),
      },
      modelCreditLot: { findFirst: vi.fn(async () => null) },
      spacePolicy: { findUnique: async () => null },
      taughtSkill: { findMany: vi.fn(async () => []) },
      vaultCredential: { findMany: vi.fn(async () => []) },
      agentSkill: { findMany: vi.fn(async () => []) },
      $queryRaw: vi.fn(async () => []),
      externalEffect: { findMany: vi.fn(async () => []) },
      userActionApprovalRule: { findMany: vi.fn(async () => []) },
      userActionAutoReviewPreference: { findUnique: vi.fn(async () => null) },
      artifact: { findMany: vi.fn(async () => []) },
    },
    roles ?? [
      {
        userId: USER_ID,
        role: "main",
        position: 0,
        thinkingLevel: null,
        ...(creditPrimary ? { ...BACKUP, creditOfferingId: "approved" } : PRIMARY),
      },
      ...(withBackupRole
        ? [
            {
              userId: USER_ID,
              role: "main",
              position: 1,
              thinkingLevel: null,
              ...BACKUP,
              ...(creditPrimary
                ? { credentialId: connection(BACKUP.provider, "secret-backup").id }
                : {}),
            },
          ]
        : []),
    ],
  );
  // The run's lease runs in a transaction too.
  Object.assign(tx, {
    $queryRaw: vi.fn(async () => []),
    space: { findUnique: vi.fn(async () => null), findFirst: vi.fn(async () => null) },
    run: prisma.run,
  });
  const finalizeRun = vi.fn(async () => ({ continuationRunId: null }));
  const executor = createRunExecutor(
    executorDeps({
      prisma,
      billingEnabled: creditPrimary,
      secretStore: {
        load: vi.fn(async (_ciphertext: string, secretId: string) => plaintexts[secretId]),
        put: vi.fn(async () => ({ ciphertext: "sealed-marker" })),
        delete: vi.fn(async () => undefined),
      },
      runtime: fakeRuntime(runtimeRun),
      sandbox: {
        describe: () => ({ capabilities: { graphical: false } }),
        listFiles: vi.fn(async () => []),
        readFile: vi.fn().mockRejectedValue(new Error("missing")),
        exportWorkspace: vi.fn(async function* () {
          yield* [];
        }),
      },
      events: { append: vi.fn(async () => undefined), finalizeRun },
    }),
  );
  await executor.continueRun("run-1", "worker-1");
  return {
    request,
    run,
    runtimeRun,
    finalizeRun,
    usage,
    operatorLookup: prisma.userModelCredential.findUnique,
  };
}

describe("a main model that cannot start runs on the member's backup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("starts inference before the optional version write finishes", async () => {
    const { run, request } = await runTurn({ primaryConnected: false, delayVersion: true });
    expect(request).toBeDefined();
    expect(run).toMatchObject({ promptVersion: promptVersion() });
  });

  it("correlates setup and the initial model request on the same attempt", async () => {
    const original = getLogger();
    const sink = createTestSink();
    vi.stubEnv("GIT_SHA", "test-revision");
    installLogger(createLogger({ service: "test", sinks: [sink] }));
    try {
      await runTurn({ primaryConnected: false });
      const identity = {
        "run.id": "run-1",
        "run.attempt_id": "attempt-1",
        "run.revision": "test-revision",
        "run.process_age_ms": expect.any(Number),
        "run.resumed": false,
      };
      expect(sink.events.find((e) => e.message === "run.assembly_timing")).toMatchObject(identity);
      expect(sink.events.find((e) => e.message === "run.response_timing")).toMatchObject({
        ...identity,
        "model.provider": BACKUP.provider,
        "model.id": BACKUP.modelId,
        "run.send_to_model_ms": expect.any(Number),
        "run.attempt_to_model_ms": expect.any(Number),
      });
      expect(
        sink.events.find((e) => e.message === "model.primary_unavailable.backup_used"),
      ).toMatchObject({
        runId: "run-1",
        "model.provider": BACKUP.provider,
        "model.id": BACKUP.modelId,
        reason: "no_primary_model",
      });
    } finally {
      installLogger(original);
    }
  });

  it("starts on the explicit personal backup when its credit primary's operator key is missing", async () => {
    const original = getLogger();
    const sink = createTestSink();
    installLogger(createLogger({ service: "test", sinks: [sink] }));
    try {
      const { request, run, operatorLookup, finalizeRun } = await runTurn({
        primaryConnected: false,
        creditPrimary: true,
      });
      expect(operatorLookup).toHaveBeenCalledWith({ where: { id: "missing-operator-key" } });
      expect(request?.model).toMatchObject({
        provider: BACKUP.provider,
        id: BACKUP.modelId,
        apiKey: "fake-backup-key",
        connectionId: connection(BACKUP.provider, "secret-backup").id,
      });
      expect(request?.model.callObserver).toBeUndefined();
      expect(run).toMatchObject({ modelProvider: BACKUP.provider, modelId: BACKUP.modelId });
      expect(finalizeRun).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed" }));
      expect(
        sink.events.find((e) => e.message === "model.primary_unavailable.backup_used"),
      ).toMatchObject({
        runId: "run-1",
        "model.provider": BACKUP.provider,
        "model.id": BACKUP.modelId,
        "primary_model.provider": BACKUP.provider,
        "primary_model.id": BACKUP.modelId,
        reason: "credit_connection_unavailable",
      });
    } finally {
      installLogger(original);
    }
  });
  it("keeps secret-store outages retryable rather than treating them as broken model choices", () => {
    expect(isTerminalModelSetupError(new SecretStoreUnavailableError(503, "fake-outage"))).toBe(
      false,
    );
  });
  it("starts on the backup when the main model has no connection", async () => {
    const { request, run, finalizeRun } = await runTurn({ primaryConnected: false });

    expect(request?.model).toMatchObject({
      provider: BACKUP.provider,
      id: BACKUP.modelId,
      apiKey: "fake-backup-key",
    });
    expect(request?.fallbackModels).toEqual([]);
    expect(run).toMatchObject({
      modelProvider: BACKUP.provider,
      modelId: BACKUP.modelId,
      promptVersion: promptVersion(),
    });
    expect(finalizeRun).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed" }));
  });

  it("starts on the backup when the provider rejects the main model's sign-in", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "invalid_grant", error_description: "revoked" }), {
          status: 400,
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { request, run, finalizeRun } = await runTurn({ primaryConnected: true });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(request?.model).toMatchObject({ provider: BACKUP.provider, id: BACKUP.modelId });
    expect(request?.model.oauth).toBeUndefined();
    expect(run).toMatchObject({ modelProvider: BACKUP.provider, modelId: BACKUP.modelId });
    expect(finalizeRun).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed" }));
  });

  it("fails as before when no backup can start either", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "invalid_grant", error_description: "revoked" }), {
            status: 400,
          }),
      ),
    );

    const { runtimeRun, finalizeRun } = await runTurn({
      primaryConnected: true,
      backupConnected: false,
    });

    expect(runtimeRun).not.toHaveBeenCalled();
    expect(finalizeRun).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "failed", error: OAUTH_RECONNECT_REQUIRED_ERROR }),
    );
  });

  it("starts on the provider's next connection when the first one needs a new sign-in", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );

    const { request, run, finalizeRun } = await runTurn({
      primaryConnected: true,
      withBackupRole: false,
      credentials: [
        connection(PRIMARY.provider, "secret-retired", "codex-retired", 0),
        connection(PRIMARY.provider, "secret-second", "codex-second", 1),
      ],
    });

    expect(request?.model).toMatchObject({ provider: PRIMARY.provider, id: PRIMARY.modelId });
    expect(run).toMatchObject({ modelProvider: PRIMARY.provider, modelId: PRIMARY.modelId });
    expect(finalizeRun).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed" }));
    // The connection that could not start is not offered again once the run is going.
    expect(request?.fallbackModels ?? []).toEqual([]);
  });

  it("tries the same model on the next connection before another backup model", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );

    const { request } = await runTurn({
      primaryConnected: true,
      credentials: [
        connection(PRIMARY.provider, "secret-retired", "codex-retired", 0),
        connection(PRIMARY.provider, "secret-second", "codex-second", 1),
        connection(BACKUP.provider, "secret-backup"),
      ],
    });

    expect(request?.model).toMatchObject({ provider: PRIMARY.provider, id: PRIMARY.modelId });
  });
});

// The member's connection order, end to end through the executor: which connection a run starts
// on, where it moves when that one stops, and the connection recorded on the run and its usage.
describe("connection order decides where a run starts and moves", () => {
  const A = "codex-a";
  const B = "codex-b";
  const KEY = "codex-key";
  const mainOn = (credentialId?: string): RoleRow => ({
    userId: USER_ID,
    role: "main",
    position: 0,
    thinkingLevel: null,
    ...PRIMARY,
    ...(credentialId ? { credentialId } : {}),
  });
  const callOn = (next: AgentRunRequest, connectionId?: string) =>
    next.onUsage?.({
      type: "usage",
      provider: next.model.provider,
      model: next.model.id,
      inputTokens: 10,
      outputTokens: 5,
      ...(connectionId ? { connectionId } : {}),
    });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("(a) starts on the connection moved to the top when the main model was saved on another", async () => {
    // Saved while A was first; then the member drags B above A.
    const roles = [mainOn(A)];
    const before = [
      connection(PRIMARY.provider, "secret-second", A, 0),
      connection(PRIMARY.provider, "secret-second", B, 1),
    ];
    const after = [
      { ...before[1]!, priority: 0 },
      { ...before[0]!, priority: 1 },
    ];
    const matches = (row: RoleRow, where: Record<string, unknown>) =>
      Object.entries(where).every(([key, value]) => row[key as keyof RoleRow] === value);
    const roleTable = {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        roles.filter((row) => matches(row, where)),
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        roles.find((row) => matches(row, where)) ?? null,
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: { credentialId: string };
      }) => {
        const hit = roles.filter((row) => matches(row, where));
        for (const row of hit) row.credentialId = data.credentialId;
        return { count: hit.length };
      },
    };
    for (const move of primaryConnectionMoves(before, after)) {
      await moveRolePrimariesToConnection(
        {
          userModelRoleChoice: roleTable,
          spaceModelRoleChoice: { findMany: async () => [] },
        } as unknown as Parameters<typeof moveRolePrimariesToConnection>[0],
        { userId: USER_ID, spaceId: "space-1" },
        move,
        async () => true,
      );
    }

    const { request, run, usage } = await runTurn({
      primaryConnected: true,
      credentials: after,
      roles,
      respond: async (next) => {
        await callOn(next, next.model.connectionId);
      },
    });

    expect(request?.model).toMatchObject({ provider: PRIMARY.provider, connectionId: B });
    expect(run.modelCredentialId).toBe(B);
    expect(usage.map((row) => row.modelCredentialId)).toEqual([B]);
  });

  it("(b) moves to the next connection when the top one hits its limit mid-run", async () => {
    const { request, run, usage, finalizeRun } = await runTurn({
      primaryConnected: true,
      withBackupRole: false,
      credentials: [
        connection(PRIMARY.provider, "secret-second", B, 0),
        connection(PRIMARY.provider, "secret-second", A, 1),
      ],
      respond: async (next) => {
        await callOn(next, next.model.connectionId);
        // B answers "usage limit reached"; the runtime takes the first fallback.
        const fallback = next.fallbackModels?.[0];
        if (!fallback) throw new Error("no fallback offered");
        const resolved = await next.resolveFallbackModel?.(
          fallback.provider,
          fallback.id,
          fallback.connectionId,
        );
        await next.onModelChange?.(fallback.provider, fallback.id, fallback.connectionId);
        // A call the runtime cannot attribute itself is charged to the connection now serving.
        await callOn(next);
        expect(resolved?.connectionId).toBe(A);
      },
    });

    expect(request?.model).toMatchObject({ connectionId: B });
    expect(request?.fallbackModels).toEqual([
      { provider: PRIMARY.provider, id: PRIMARY.modelId, connectionId: A, thinkingLevel: null },
    ]);
    expect(run.modelCredentialId).toBe(A);
    expect(usage.map((row) => row.modelCredentialId)).toEqual([B, A]);
    expect(finalizeRun).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed" }));
  });

  it("(c) skips a top connection that needs a new sign-in and starts on the next", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );

    const { request, run, usage } = await runTurn({
      primaryConnected: true,
      withBackupRole: false,
      credentials: [
        connection(PRIMARY.provider, "secret-retired", B, 0),
        connection(PRIMARY.provider, "secret-second", A, 1),
      ],
      respond: async (next) => {
        await callOn(next, next.model.connectionId);
      },
    });

    expect(request?.model).toMatchObject({ provider: PRIMARY.provider, id: PRIMARY.modelId });
    expect(request?.model.oauth).toBeDefined();
    expect(run.modelCredentialId).toBe(A);
    expect(usage.map((row) => row.modelCredentialId)).toEqual([A]);
  });

  it("(d) takes an API key of the same provider in its place in the order", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    const asOffered = (id: string) => ({
      provider: PRIMARY.provider,
      id: PRIMARY.modelId,
      connectionId: id,
      thinkingLevel: null,
    });

    // At start: the signed-in top connection is dead, so the run starts on the key below it.
    const failed = await runTurn({
      primaryConnected: true,
      withBackupRole: false,
      credentials: [
        connection(PRIMARY.provider, "secret-retired", B, 0),
        connection(PRIMARY.provider, "secret-key", KEY, 1),
      ],
    });
    expect(failed.run.modelCredentialId).toBe(KEY);
    expect(failed.request?.model.apiKey).toBe("fake-codex-key");

    // A key between two sign-ins is used in order at start, then the second sign-in follows it.
    const skipped = await runTurn({
      primaryConnected: true,
      withBackupRole: false,
      credentials: [
        connection(PRIMARY.provider, "secret-retired", B, 0),
        connection(PRIMARY.provider, "secret-key", KEY, 1),
        connection(PRIMARY.provider, "secret-second", A, 2),
      ],
    });
    expect(skipped.run.modelCredentialId).toBe(KEY);
    expect(skipped.request?.fallbackModels).toEqual([asOffered(A)]);

    // A healthy sign-in on top offers the key and then the second sign-in, in order.
    const healthy = await runTurn({
      primaryConnected: true,
      withBackupRole: false,
      credentials: [
        connection(PRIMARY.provider, "secret-second", B, 0),
        connection(PRIMARY.provider, "secret-key", KEY, 1),
        connection(PRIMARY.provider, "secret-second", A, 2),
      ],
    });
    expect(healthy.run.modelCredentialId).toBe(B);
    expect(healthy.request?.fallbackModels).toEqual([asOffered(KEY), asOffered(A)]);
  });
});
