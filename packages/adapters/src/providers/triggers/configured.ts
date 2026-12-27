// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import type { AppTriggerProvider } from "@krypton/adapter-kit";
import {
  ComposioTriggerProvider,
  composioTriggerConfigFromEnv,
} from "./composio/composio-trigger.js";
import {
  GitHubAppTriggerProvider,
  githubAppTriggerConfigFromEnv,
} from "./github/github-trigger.js";
import { GmailTriggerProvider, gmailTriggerConfigFromEnv } from "./gmail/gmail-trigger.js";
import {
  PipedreamTriggerProvider,
  pipedreamTriggerConfigFromEnv,
} from "./pipedream/pipedream-trigger.js";

export class AppTriggerRegistry {
  private readonly providers = new Map<string, AppTriggerProvider>();

  register(provider: AppTriggerProvider): this {
    this.providers.set(provider.describe().id, provider);
    return this;
  }

  get(providerId: string): AppTriggerProvider | undefined {
    return this.providers.get(providerId);
  }

  list(): AppTriggerProvider[] {
    return [...this.providers.values()];
  }
}

export function configuredAppTriggerRegistry(
  env: Parameters<typeof gmailTriggerConfigFromEnv>[0] &
    Parameters<typeof composioTriggerConfigFromEnv>[0] &
    Parameters<typeof pipedreamTriggerConfigFromEnv>[0] &
    Parameters<typeof githubAppTriggerConfigFromEnv>[0] & { KRYPTON_APP_TRIGGERS?: string },
): AppTriggerRegistry {
  const registry = new AppTriggerRegistry();
  // Krypton fork: opt-in. Without a provider the public webhook answers 404 and nothing is offered,
  // so keys set for another feature never open it.
  if (env.KRYPTON_APP_TRIGGERS?.trim() !== "on") return registry;
  const gmail = gmailTriggerConfigFromEnv(env);
  if (gmail) registry.register(new GmailTriggerProvider(gmail));
  const composio = composioTriggerConfigFromEnv(env);
  if (composio) registry.register(new ComposioTriggerProvider(composio));
  const pipedream = pipedreamTriggerConfigFromEnv(env);
  if (pipedream) registry.register(new PipedreamTriggerProvider(pipedream));
  const github = githubAppTriggerConfigFromEnv(env);
  if (github) registry.register(new GitHubAppTriggerProvider(github));
  return registry;
}
