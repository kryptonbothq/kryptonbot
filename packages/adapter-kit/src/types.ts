// Modified for the Krypton fork, October 2026: application identity and runtime namespace; the Memories page browser.
import type { ToolQuestion, ToolQuestionAnswer } from "@krypton/contracts";
import type { SemanticMemoryResponse } from "./memory.js";

export interface AdapterContext {
  operationId: string;
  traceId: string;
  spaceId: string;
  userId: string;
  botId?: string;
  runId?: string;
  /** Opaque fence for releasing a graphical screen without tearing down its replacement. */
  screenLeaseId?: string;
  /** Retain a completed run's screen for reuse by this bot. */
  keepScreenWarm?: boolean;
  /** When releasing a screen after cancel, also stop orphaned browser work on that screen. */
  cancelRunWork?: boolean;
  signal: AbortSignal;
  /** Asks the person who owns the run a tool server's question and waits for the answer. Absent
   * when the run has nobody to ask; the question is then declined. */
  askPerson?: ToolAsk;
  /** Reads a file from the bot's computer for a tool's file input. Absent outside a run. */
  readComputerFile?: (path: string) => Promise<ComputerFile>;
  /** Organization identity for a managed connector authorization. */
  organizationId?: string;
  /** Connected external accounts available to this run, including their owning connector. */
  connectedConnections?: ConnectedConnector[];
}

export interface ComputerFile {
  name: string;
  mimeType: string;
  content: Uint8Array;
}

export type ToolAsk = (question: ToolQuestion, signal: AbortSignal) => Promise<ToolQuestionAnswer>;

export interface ConnectedConnector {
  id: string;
  connectorId: string;
  externalId: string;
  displayName: string;
  providerRef?: string;
  organizationId?: string;
}

export interface AdapterDescriptor<TCapabilities> {
  id: string;
  contractVersion: string;
  adapterVersion: string;
  capabilities: TCapabilities;
}

/** Krypton fork: one bot's durable memory, or the Space's shared memory. */
export type SemanticMemoryTarget = { kind: "bot"; botId: string } | { kind: "shared" };

export interface SemanticMemoryEntry {
  id: string;
  memory: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SemanticMemoryBrowsePage {
  entries: SemanticMemoryEntry[];
  page: number;
  totalPages: number;
  total: number;
}

/** Krypton fork: lets the Memories page count, read, add, edit and forget durable memories. */
export interface SemanticMemoryBrowser {
  count(
    target: SemanticMemoryTarget,
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse<number>>;
  /** With a query, returns the best matches on one page; without, pages newest first. */
  list(
    request: { target: SemanticMemoryTarget; page: number; limit: number; query?: string },
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse<SemanticMemoryBrowsePage>>;
  add(
    request: { target: SemanticMemoryTarget; content: string },
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse>;
  update(
    request: { target: SemanticMemoryTarget; id: string; content: string },
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse>;
  remove(
    request: { target: SemanticMemoryTarget; id: string },
    context: AdapterContext,
  ): Promise<SemanticMemoryResponse>;
}
