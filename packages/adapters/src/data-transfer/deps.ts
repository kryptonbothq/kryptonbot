import type { JobPublisher, MemoryStore, SecretStore } from "@krypton/adapter-kit";
import type { createGroupRepos, createRepos, PrismaClient } from "@krypton/db";
import type { MemoryProviderResolver } from "../memory/memory-provider-factory.js";
import type { DataTransferArchiveStore } from "./archive-store.js";

/** Everything the export and import jobs need; the worker composes it, tests fake it. */
export interface DataTransferDeps {
  prisma: PrismaClient;
  store: DataTransferArchiveStore;
  jobs: JobPublisher;
  memory: MemoryStore;
  memoryProviders: MemoryProviderResolver;
  repos: ReturnType<typeof createRepos>;
  groupRepos: ReturnType<typeof createGroupRepos>;
  edition: "free" | "cloud";
  appVersion: string;
  env?: NodeJS.ProcessEnv;
  /** Krypton fork hook: reads the encrypted MCP stdio arguments for export. Without it only legacy plaintext arguments export. */
  secrets?: SecretStore;
}
