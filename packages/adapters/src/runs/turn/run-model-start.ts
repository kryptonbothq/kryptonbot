// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { AgentRunModel, AgentRunRequest } from "@krypton/adapter-kit";
import { isModelCredentialRejected } from "@krypton/adapter-kit";
import type { ModelRoleChoice, ModelRoleSettings } from "@krypton/contracts";
import { creditOfferingFromConnectionId, modelRoleConnectionId } from "@krypton/contracts";
import {
  isTimeoutError,
  MISSING_MODEL_RUN_ERROR,
  MODEL_ACCESS_REQUIRED_RUN_ERROR,
} from "@krypton/core";
import {
  listProviderModelCredentials,
  memberHasModelAccess,
  vendorSiblingProvider,
} from "@krypton/db";
import { getLogger } from "@krypton/logging";
import { HostedModelCreditsRequiredError } from "../../models/credits/model-credit-observer.js";
import type { SavedDeploymentModel } from "../../models/deployment-model.js";
import { withoutDeclinedModels } from "../../models/model-ai-recipient.js";
import type { DeploymentModelDefaults } from "../../models/model-roles.js";
import {
  effectiveModelRole,
  ORGANIZATION_MODEL_CONNECTION_PREFIX,
  withModelDefaults,
  withSameProviderFallbacks,
} from "../../models/model-roles.js";
import type { ModelCredential } from "../../models/model-selection.js";
import { isCatalogModelChoice, modelCredentialKind } from "../../models/model-selection.js";
import { isRetiredModelCredentialError } from "../../runtime/pi/models/pi-oauth.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import {
  isTerminalModelSetupError,
  modelCreditBillingEnabled,
  modelSetupFailureReason,
  resolveConnectedModelKey,
  resolveModelKey,
} from "./run-model.js";

/** The model a run is on, for putting the provider's other connections next in line. */
export interface ActiveRunModel {
  provider: string;
  modelId: string;
  thinkingLevel: string | null | undefined;
  credential: NonNullable<ModelCredential>;
}

/** The run's backup models, loaded once, and the first of them that starts. */
export function runModelBackups(
  deps: ExecutorDeps,
  run: { id: string; userId: string; spaceId: string; modelPinned: boolean },
  defaults: DeploymentModelDefaults,
  scripted: boolean,
  registerSecrets: (values: string[]) => void,
  fixedPrimaryConnection = false,
  mainRole?: ModelRoleSettings,
) {
  let backupChoices: Promise<ModelRoleChoice[]> | undefined;
  // A fixed primary connection must not silently switch to an account backup.
  const load = () =>
    (backupChoices ??=
      scripted || fixedPrimaryConnection
        ? Promise.resolve([])
        : (mainRole
            ? Promise.resolve(withModelDefaults(mainRole, "main", defaults))
            : effectiveModelRole(deps.prisma, run, "main", defaults)
          )
            .then((role) => withoutDeclinedModels(deps, run, role.backups))
            .catch((error: unknown) => {
              getLogger().warn("Backup models could not be loaded", {
                runId: run.id,
                reason: isTimeoutError(error) ? "timeout" : "load_failed",
                error,
              });
              return [];
            }));
  // Backups that could not start here are not offered again once the model runs.
  const unavailable = new Set<ModelRoleChoice>();
  // The same model on a connection that could not start it: [provider, model, connection].
  const connectionsUnavailable = new Set<string>();
  const connectionKey = (choice: {
    provider: string;
    modelId: string;
    credentialId?: string | null;
  }) => JSON.stringify([choice.provider, choice.modelId, choice.credentialId ?? null]);
  // The provider's other connections take over the same model and effort first, in the
  // member's order, before any other backup model (a pinned connection is only first).
  const withProviderConnections = async (
    backups: readonly ModelRoleChoice[],
    active: ActiveRunModel,
  ): Promise<ModelRoleChoice[]> => {
    if (scripted) return [...backups];
    const kindOf = (secretId: string) =>
      modelCredentialKind(deps.prisma, deps.secretStore, run.userId, secretId);
    try {
      return withSameProviderFallbacks(
        backups,
        {
          provider: active.provider,
          modelId: active.modelId,
          thinkingLevel: active.thinkingLevel,
          credentialId: active.credential.id,
        },
        await Promise.all(
          (
            await Promise.all(
              [active.provider, vendorSiblingProvider(active.provider)].flatMap((provider) =>
                provider ? [listProviderModelCredentials(deps.prisma, run, provider)] : [],
              ),
            )
          )
            .flat()
            .filter((entry, at, all) => all.findIndex((other) => other.id === entry.id) === at)
            .map(async (connection) => ({
              ...connection,
              kind: await kindOf(connection.secretId),
            })),
        ),
        // A ChatGPT sign-in and an OpenAI key hand over when both serve the model id.
        (provider) => isCatalogModelChoice(provider, active.modelId),
      );
    } catch (error) {
      getLogger().warn("Other connections could not be loaded", { runId: run.id, error });
      return [...backups];
    }
  };
  // A main model with no connection, or whose provider refused its sign-in, runs on the
  // same model on the provider's other connections first, then on the first backup that
  // starts. A pinned run asked for its model and keeps it, on any of its connections.
  const startOnBackup = async (
    failedPrimary?: ActiveRunModel,
    primary?: { provider?: string | null; id?: string | null; reason?: string },
  ) => {
    const backups = run.modelPinned ? [] : await load();
    const choices = failedPrimary ? await withProviderConnections(backups, failedPrimary) : backups;
    let skippedBackups = 0;
    for (const choice of choices) {
      try {
        const backup = await resolveConnectedModelKey(
          deps,
          run,
          choice.provider,
          choice.modelId,
          registerSecrets,
          true,
          modelRoleConnectionId(choice),
        );
        getLogger().warn("model.primary_unavailable.backup_used", {
          runId: run.id,
          "model.provider": choice.provider,
          "model.id": choice.modelId,
          ...(primary?.provider ? { "primary_model.provider": primary.provider } : {}),
          ...(primary?.id ? { "primary_model.id": primary.id } : {}),
          reason: primary?.reason ?? "primary_unavailable",
          ...(skippedBackups > 0 ? { skippedBackups } : {}),
        });
        return {
          provider: choice.provider,
          id: choice.modelId,
          credential: backup.credential,
          thinkingLevel: (choice.thinkingLevel ??
            null) as AgentRunRequest["model"]["thinkingLevel"],
          resolved: backup.resolved,
        };
      } catch {
        // Resolver errors can carry credential details, so only the outcome is kept.
        skippedBackups += 1;
        unavailable.add(choice);
        connectionsUnavailable.add(connectionKey(choice));
      }
    }
    return undefined;
  };
  return {
    load,
    unavailable,
    connectionsUnavailable,
    connectionKey,
    withProviderConnections,
    startOnBackup,
  };
}

/**
 * The model a run starts on: its selected model, else the first backup that starts. Returns the
 * failure to record on the run when none can start; a credential refusal worth retrying throws.
 */
export async function startRunModel(
  deps: ExecutorDeps,
  run: { userId: string; spaceId: string },
  selected: {
    provider: string | null | undefined;
    id: string | null | undefined;
    credential: Awaited<ReturnType<typeof resolveConnectedModelKey>>["credential"];
    thinkingLevel: AgentRunRequest["model"]["thinkingLevel"];
    connectionId?: string;
    fixedPersonalConnection?: boolean;
    adminSettings?: SavedDeploymentModel | null;
  },
  restored: { main: AgentRunModel; computer?: AgentRunModel } | undefined,
  backups: ReturnType<typeof runModelBackups>,
  registerSecrets: (values: string[]) => void,
) {
  const pinned = restored?.main;
  const modelAccessDenied = async () =>
    (await modelCreditBillingEnabled(deps)) && !(await memberHasModelAccess(deps.prisma, run));
  let start: Awaited<ReturnType<typeof backups.startOnBackup>>;
  let primaryFailure = { message: MISSING_MODEL_RUN_ERROR, accountFailure: true };
  let primaryReason = "no_primary_model";
  let retryPrimary: unknown;
  let failedPrimary: ActiveRunModel | undefined;
  if (selected.provider && selected.id) {
    const connectionId = pinned?.connectionId ?? selected.connectionId;
    if (
      !connectionId?.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX) &&
      (await modelAccessDenied())
    ) {
      return { failure: { message: MODEL_ACCESS_REQUIRED_RUN_ERROR, accountFailure: true } };
    }
    try {
      start = {
        provider: selected.provider,
        id: selected.id,
        credential: selected.credential,
        thinkingLevel: selected.thinkingLevel,
        resolved: pinned
          ? {
              ...pinned,
              connectionId: pinned.connectionId,
              apiKey: pinned.apiKey,
              callObserver: pinned.callObserver,
              oauth: pinned.oauth?.credential,
              persistOAuth: pinned.oauth?.persist,
              refreshOAuth: pinned.oauth?.refresh,
              retireOAuth: pinned.oauth?.retire,
              redact: [],
            }
          : await resolveModelKey(
              deps,
              run.userId,
              run.spaceId,
              selected.credential,
              selected.provider,
              selected.id,
              registerSecrets,
              {
                adminSettings: selected.adminSettings,
                connectionId: selected.connectionId,
                fixedPersonalConnection: selected.fixedPersonalConnection,
                creditOfferingId: creditOfferingFromConnectionId(selected.connectionId),
                requireStoredSecret: Boolean(
                  selected.connectionId && !creditOfferingFromConnectionId(selected.connectionId),
                ),
              },
            ),
      };
    } catch (error) {
      // An incompatible saved model or a dead (already retired) credential is a
      // configuration error: record it on the run rather than retrying setup.
      const terminal = isTerminalModelSetupError(error);
      if (!terminal && !isModelCredentialRejected(error)) throw error;
      primaryReason = modelSetupFailureReason(error);
      primaryFailure = {
        message: error instanceof Error ? error.message : "Connect the provider again.",
        accountFailure:
          error instanceof HostedModelCreditsRequiredError || isRetiredModelCredentialError(error),
      };
      if (!terminal) retryPrimary = error;
      if (selected.credential) {
        failedPrimary = {
          provider: selected.provider,
          modelId: selected.id,
          thinkingLevel: selected.thinkingLevel,
          credential: selected.credential,
        };
        backups.connectionsUnavailable.add(
          backups.connectionKey({
            provider: selected.provider,
            modelId: selected.id,
            credentialId: selected.credential.id,
          }),
        );
      }
    }
  } else if (await modelAccessDenied()) {
    return { failure: { message: MISSING_MODEL_RUN_ERROR, accountFailure: true } };
  }
  start ??= await backups.startOnBackup(failedPrimary, {
    provider: selected.provider,
    id: selected.id,
    reason: primaryReason,
  });
  if (!start) {
    if (retryPrimary) throw retryPrimary;
    return { failure: primaryFailure };
  }
  return {
    start: {
      ...start,
      resolved: { ...start.resolved, fixedPersonalConnection: selected.fixedPersonalConnection },
    },
  };
}
