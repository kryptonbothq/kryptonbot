// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { createHash, randomUUID } from "node:crypto";
import type {
  AdapterContext,
  CommandRequest,
  ComputerActionRequest,
  ComputerFileEntry,
  ComputerInput,
  ComputerObservation,
  ComputerRef,
  ControlLeaseRef,
  PageBrowserCommand,
  PageBrowserResult,
  PortableFile,
  ProcessEvent,
  SandboxProvider,
  ScreenRequest,
  ScreenSession,
  StreamedPortableFile,
  TerminalRequest,
  WorkspaceExportLimits,
} from "@krypton/adapter-kit";
import {
  INVALID_BROWSER_REQUEST,
  SandboxDamagedError,
  SandboxFileTooLargeError,
  SandboxRequestRejectedError,
  SandboxUnavailableError,
  SandboxUnresponsiveError,
  WorkspaceTooLargeError,
} from "@krypton/adapter-kit";
import { COMPUTER_UNRESPONSIVE_ERROR } from "@krypton/contracts";
import {
  cancelResponseBody,
  deadlineSignal,
  errorCode,
  readErrorTextWithin,
  readResponseWithin,
  requestDeadline,
  withAbort,
} from "@krypton/core";
import { boundedSandboxCommandTimeoutMs } from "@krypton/core/node/sandbox-command";
import { resolveSupervisorToken } from "@krypton/core/node/secrets-guard";
import { outgoingCorrelationHeaders } from "@krypton/logging";
import { sandboxCommandArgv } from "../../../computers/sandbox/sandbox-command-environment.js";
import {
  isSandboxGoneError,
  sandboxNotFoundError,
} from "../../../computers/sandbox/sandbox-errors.js";
import { ComputerScreenUnavailableError } from "../../../computers/screens/computer-screens.js";
import {
  boundedComputerActions,
  clampRounded,
  computerObservation,
  normalizeWorkspacePath,
  workspaceCwd,
} from "../../../computers/screens/computer-support.js";
import { kryptonBusyMessage, kryptonProvisionLimits } from "../../../krypton-computer-capacity.js";
import {
  rechunk,
  SANDBOX_FILE_CHUNK_BYTES,
  SANDBOX_FILE_CHUNKS_FEATURE,
  SandboxChunkedWritesUnsupportedError,
  slices,
} from "../../../sandbox-file-chunks.js";
import { shouldSkipPortableWorkspaceFile } from "../../../storage/workspace-save-policy.js";

export const MAX_SANDBOX_ERROR_RESPONSE_BYTES = 8 * 1024;
export const MAX_SANDBOX_SUCCESS_RESPONSE_BYTES = 16 * 1024 * 1024;
export const SCREEN_RELEASE_TIMEOUT_MS = 8_000;
/**
 * The largest file written whole (base64 in a JSON body). The API builds the base64 and the body
 * (~2.7x the file in memory), so a bigger file is refused here before either exists. Larger
 * files go through chunked writes when the supervisor advertises them.
 */
export const SANDBOX_FILE_WRITE_MAX_BYTES = 64 * 1024 * 1024;
/** A file may grow this much between a workspace listing and its read. */
const EXPORT_READ_SLACK_BYTES = 1024 * 1024;
/** Raw bytes a supervisor older than chunked writes takes in one file write (16 MB of base64). */
const LEGACY_FILE_WRITE_MAX_BYTES = 12 * 1024 * 1024;
/** How long a computer gets to run a trivial health check. */
export const HEALTH_CHECK_TIMEOUT_MS = 10_000;
const HOME_UNWRITABLE = "unwritable";
const HOME_CHECK = ["/bin/sh", "-c", `test -w . || echo ${HOME_UNWRITABLE}`];
const SANDBOX_ERROR_RESPONSE_TIMEOUT_MS = 1_000;
/** Krypton fork: a supervisor without chunked writes is asked again after this (it may be updated). */
const CHUNKED_FILES_RECHECK_MS = 60_000;
/** Krypton fork: deadline for removing a failed upload's part file. */
const CHUNK_ABORT_TIMEOUT_MS = 10_000;

function unwritableHome() {
  return new SandboxDamagedError({ cause: new Error("the computer cannot write its home folder") });
}

// Failures before a connection to the supervisor existed: the request never reached it.
const UNSENT_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function neverReachedSupervisor(error: unknown): boolean {
  let current = error;
  for (let depth = 0; current instanceof Error && depth < 3; depth += 1) {
    const code = errorCode(current);
    if (typeof code === "string" && UNSENT_CODES.has(code)) return true;
    current = current.cause;
  }
  return false;
}
const SANDBOX_SUCCESS_RESPONSE_TIMEOUT_MS = 30_000;

export class ComputerCapacityError extends Error {
  constructor(
    readonly status: 429 | 503,
    message?: string,
  ) {
    super(
      message ??
        (status === 429
          ? "Computer capacity reached. Stop another computer and retry."
          : "Computer capacity is being reconciled. Retry shortly."),
    );
    this.name = "ComputerCapacityError";
  }
}

async function safeBody(res: Response, signal?: AbortSignal): Promise<string> {
  const text = await readErrorTextWithin(res, {
    maxBytes: MAX_SANDBOX_ERROR_RESPONSE_BYTES,
    timeoutMs: SANDBOX_ERROR_RESPONSE_TIMEOUT_MS,
    signal,
  });
  return text.slice(0, 200);
}

async function readSandboxJson<T>(
  res: Response,
  signal: AbortSignal,
  maxBytes = MAX_SANDBOX_SUCCESS_RESPONSE_BYTES,
): Promise<T> {
  const bytes = await readResponseWithin(res, {
    maxBytes,
    tooLargeMessage: `sandbox response exceeds ${maxBytes} bytes`,
    signal: deadlineSignal(SANDBOX_SUCCESS_RESPONSE_TIMEOUT_MS, signal),
  });
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

function encodedFileResponseLimit(maxBytes: number | undefined): number {
  if (maxBytes === undefined) return MAX_SANDBOX_SUCCESS_RESPONSE_BYTES;
  // An explicit file limit is already the caller's memory-safety contract.
  // Account for base64 expansion plus the small JSON envelope without applying
  // the generic response cap, which would reject valid files above ~12 MiB.
  return Math.ceil(maxBytes / 3) * 4 + 1024;
}

/** Named so the API's isSandboxGoneError recognizes it and clears the dead computer row. */
function sandboxGoneError(computer: ComputerRef): Error {
  return sandboxNotFoundError(`sandbox ${computer.id} is not running`);
}

export class DockerSandboxProvider implements SandboxProvider {
  private readonly supervisorToken: string;
  /** Krypton fork: whether this supervisor takes chunked writes and range reads (from /health). */
  private chunkedFiles?: Promise<boolean>;
  /** When `chunkedFiles` is asked again: never for a yes, soon for a no. */
  private chunkedFilesUntil = 0;
  /**
   * Computers that left a command unanswered, checked before their next use. The value counts
   * stalls, so a check that started before a newer stall does not clear it.
   */
  private readonly unresponsive = new Map<string, number>();
  private stalls = 0;
  /** One check per computer, shared by every caller that needs it meanwhile. */
  private readonly healthChecks = new Map<string, Promise<void>>();

  constructor(
    private readonly supervisorUrl: string,
    supervisorToken?: string,
  ) {
    this.supervisorToken = supervisorToken ?? resolveSupervisorToken(process.env);
  }

  describe() {
    return {
      id: "docker",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        graphical: true,
        pty: true,
        snapshots: true,
        takeover: true,
        persistentHome: true,
        multiScreen: true,
      },
    };
  }

  private url(path: string) {
    return `${this.supervisorUrl.replace(/\/$/, "")}${path}`;
  }

  /**
   * A request the supervisor never received means it is down or restarting, as it is for a
   * moment when a release replaces it: an outage that runs wait out, not a failed computer.
   */
  private async send(path: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(this.url(path), init);
    } catch (error) {
      if (neverReachedSupervisor(error)) throw new SandboxUnavailableError({ cause: error });
      throw error;
    }
  }

  private headers(context: AdapterContext, botId?: string) {
    return {
      authorization: `Bearer ${this.supervisorToken}`,
      "x-krypton-space-id": context.spaceId,
      ...outgoingCorrelationHeaders(),
      ...(botId ? { "x-krypton-bot-id": botId } : {}),
      ...(context.botId ? { "x-krypton-screen-id": context.botId } : {}),
      ...(context.screenLeaseId ? { "x-krypton-screen-lease-id": context.screenLeaseId } : {}),
      ...(context.cancelRunWork ? { "x-krypton-cancel-run-work": "1" } : {}),
    };
  }

  async provision(
    request: { botId: string; homePath: string; timezone?: string; language?: string },
    context: AdapterContext,
  ): Promise<ComputerRef> {
    const res = await this.send("/computers", {
      method: "POST",
      headers: { ...this.headers(context, request.botId), "content-type": "application/json" },
      body: JSON.stringify({
        botId: request.botId,
        homePath: request.homePath,
        spaceId: context.spaceId,
        krypton: await kryptonProvisionLimits(context.spaceId),
        timezone: request.timezone,
        language: request.language,
      }),
      signal: context.signal,
    }).catch((error: unknown) => {
      const cause = error instanceof Error ? error.cause : undefined;
      const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
      if (
        !context.signal.aborted &&
        typeof code === "string" &&
        [
          "ECONNREFUSED",
          "ECONNRESET",
          "ETIMEDOUT",
          "EAI_AGAIN",
          "ENOTFOUND",
          "UND_ERR_CONNECT_TIMEOUT",
          "UND_ERR_HEADERS_TIMEOUT",
          "UND_ERR_SOCKET",
        ].includes(code)
      ) {
        // A lost response may conceal a successful start; admission retains authority.
        throw new ComputerCapacityError(503);
      }
      throw error;
    });
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      // Match team-screen style: regex on safeBody (already ≤200 chars), not JSON.parse.
      const limitError = detail.match(/Computer limit reached for space \(max: \d+\)/i)?.[0];
      if (res.status === 429 || res.status === 503) {
        throw new ComputerCapacityError(
          res.status,
          res.status === 429 ? limitError : kryptonBusyMessage(detail),
        );
      }
      throw new Error(`sandbox provision failed: ${res.status} ${detail}`.trim());
    }
    const body = await readSandboxJson<{ id: string; resumed?: boolean; started?: boolean }>(
      res,
      context.signal,
    );
    return {
      id: body.id,
      botId: request.botId,
      kind: "docker",
      providerRef: body.id,
      fresh: body.resumed !== true,
      ...(body.started === true ? { started: true } : {}),
    };
  }

  /** A command the computer never finished answering, unless the caller stopped waiting itself. */
  private unansweredCommand(computer: ComputerRef, error: unknown, callerSignal: AbortSignal) {
    if (callerSignal.aborted || error instanceof SandboxUnavailableError) return error;
    this.stalls += 1;
    this.unresponsive.set(computer.id, this.stalls);
    return new SandboxUnresponsiveError(COMPUTER_UNRESPONSIVE_ERROR, { cause: error });
  }

  async isRunning(computer: ComputerRef, context: AdapterContext): Promise<boolean> {
    if (computer.kind !== "docker") return false;
    return (await this.containerRunning(computer, context)) === true;
  }

  /**
   * A computer must be able to write its home folder before it is used: a container started
   * while the host could not see that folder runs with an empty one it cannot write. A computer
   * that left a command unanswered must also answer this one in time. One that fails either is
   * reported damaged, which has it stopped and started again.
   */
  async prepare(computer: ComputerRef, context: AdapterContext): Promise<void> {
    if (context.signal?.aborted) return withAbort(Promise.resolve(), context.signal);
    let check = this.healthChecks.get(computer.id);
    if (!check) {
      const started = this.unresponsive.has(computer.id)
        ? this.checkHealth(computer, context)
        : this.checkWritableHome(computer, context);
      check = started.finally(() => {
        if (this.healthChecks.get(computer.id) === check) this.healthChecks.delete(computer.id);
      });
      this.healthChecks.set(computer.id, check);
      // The check can fail after every caller has stopped waiting.
      void check.catch(() => undefined);
    }
    await withAbort(check, context.signal);
  }

  private async checkWritableHome(computer: ComputerRef, context: AdapterContext): Promise<void> {
    const signal = AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS);
    if (!(await this.checkHome(computer, { ...context, signal })).writable) throw unwritableHome();
  }

  /** Runs on its own deadline, so one caller stopping does not decide the others' check. */
  private async checkHealth(computer: ComputerRef, context: AdapterContext): Promise<void> {
    const stall = this.unresponsive.get(computer.id);
    const signal = AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS);
    let home: { ran: boolean; writable: boolean };
    try {
      home = await this.checkHome(computer, { ...context, signal });
    } catch (error) {
      // A supervisor that is down says nothing about the computer.
      if (isSandboxGoneError(error) || error instanceof SandboxUnavailableError) throw error;
      throw new SandboxDamagedError({ cause: error });
    }
    if (!home.writable) throw unwritableHome();
    if (!home.ran) throw new SandboxDamagedError();
    if (this.unresponsive.get(computer.id) === stall) this.unresponsive.delete(computer.id);
  }

  /**
   * Whether a command ran, and whether the home folder every command starts in can be written.
   * Only the command's own answer counts as unwritable; a command that could not run says nothing
   * about the folder.
   */
  private async checkHome(computer: ComputerRef, context: AdapterContext) {
    let code: number | undefined;
    let answer = "";
    for await (const event of this.execute(
      computer,
      { argv: HOME_CHECK, timeoutMs: HEALTH_CHECK_TIMEOUT_MS },
      context,
    )) {
      if (event.type === "exit") code = event.code;
      else if (event.type === "stdout") answer += event.data;
    }
    return { ran: code === 0, writable: code !== 0 || answer.trim() !== HOME_UNWRITABLE };
  }

  async *execute(
    computer: ComputerRef,
    request: CommandRequest,
    context: AdapterContext,
  ): AsyncIterable<ProcessEvent> {
    const timeoutMs = boundedSandboxCommandTimeoutMs(request.timeoutMs);
    // The supervisor enforces timeoutMs; this only ends a command it never answers for.
    const streamSignal = AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs + 15_000)]);
    const res = await this.send(`/computers/${computer.id}/exec`, {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify({
        ...request,
        argv: sandboxCommandArgv(request),
        cwd: workspaceCwd("/home/krypton", request.cwd),
        timeoutMs,
      }),
      signal: streamSignal,
    }).catch((error) => {
      throw this.unansweredCommand(computer, error, context.signal);
    });
    if (!res.ok) {
      cancelResponseBody(res);
      // A stopped container cannot run anything; report it gone so the computer is booted again.
      if ((await this.containerRunning(computer, context)) === false) {
        throw sandboxGoneError(computer);
      }
      yield { type: "stderr", data: `exec failed: ${res.status}` };
      yield { type: "exit", code: 1 };
      return;
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("ndjson")) {
      // The command may keep running after the first bytes (device-code logins).
      // Don't apply the short JSON body timeout.
      try {
        yield* readNdjsonProcessEvents(res, streamSignal);
      } catch (error) {
        throw this.unansweredCommand(computer, error, context.signal);
      }
      return;
    }
    const body = await readSandboxJson<{ stdout: string; stderr: string; code: number }>(
      res,
      context.signal,
    );
    // The supervisor answers a missing container with Docker's 404 as the command's stderr.
    if (body.code !== 0 && /no such container/i.test(body.stderr)) {
      throw sandboxGoneError(computer);
    }
    if (body.stdout) yield { type: "stdout", data: body.stdout };
    if (body.stderr) yield { type: "stderr", data: body.stderr };
    yield { type: "exit", code: body.code };
  }

  async pageBrowser(
    computer: ComputerRef,
    request: PageBrowserCommand,
    context: AdapterContext,
  ): Promise<PageBrowserResult> {
    const res = await fetch(this.url(`/computers/${computer.id}/browser`), {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify(request),
      redirect: "error",
      signal: context.signal,
    });
    if (!res.ok) {
      // Only the supervisor's own refusal of a malformed request proves nothing ran.
      if (res.status === 400) {
        const refused = await readSandboxJson<{ code?: unknown }>(res, context.signal, 4096).catch(
          () => undefined,
        );
        if (refused?.code === INVALID_BROWSER_REQUEST) throw new SandboxRequestRejectedError();
      }
      throw new Error(`page browser failed: ${res.status}`);
    }
    return readSandboxJson<PageBrowserResult>(res, context.signal, 512 * 1024);
  }

  async connectScreen(
    computer: ComputerRef,
    request: ScreenRequest,
    context: AdapterContext,
  ): Promise<ScreenSession> {
    if (request.interactive && !request.controlToken) {
      throw new Error("interactive screen requires a control token");
    }
    const res = await fetch(this.url(`/computers/${computer.id}/screen-mode`), {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify({
        interactive: request.interactive === true,
        controlToken: request.controlToken,
        revokeControl: false,
      }),
      signal: context.signal,
    });
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      throwIfScreensFull(detail);
      // A container that stopped under a "running" row (host reboot, docker stop) has no
      // screen to show; report it gone so the caller offers a boot instead of a blank error.
      if ((await this.containerRunning(computer, context)) === false) {
        throw sandboxGoneError(computer);
      }
      if (request.interactive) {
        throw new Error(`sandbox screen mode failed: ${res.status} ${detail}`.trim());
      }
      return { url: null, mimeType: "text/html", close: async () => undefined };
    }
    const body = await readSandboxJson<{ screenUrl?: string }>(res, context.signal);
    if (request.interactive && !body.screenUrl) {
      throw new Error("control screen failed to start");
    }
    return {
      url: body.screenUrl ?? this.url(`/computers/${computer.id}/screen`),
      mimeType: "text/html",
      close: async () => undefined,
    };
  }

  async connectTerminal(computer: ComputerRef, request: TerminalRequest, context: AdapterContext) {
    const res = await fetch(this.url(`/computers/${computer.id}/terminal`), {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify({ controlToken: request.controlToken, cwd: request.cwd ?? "" }),
      signal: context.signal,
    });
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      throw new Error(`sandbox terminal failed: ${res.status} ${detail}`.trim());
    }
    const body = await readSandboxJson<{ terminalUrl: string }>(res, context.signal);
    return { url: body.terminalUrl };
  }

  async setScreenControl(
    computer: ComputerRef,
    interactive: boolean,
    context: AdapterContext,
    controlToken?: string,
  ) {
    const res = await fetch(this.url(`/computers/${computer.id}/screen-mode`), {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify({ interactive, controlToken }),
      signal: context.signal,
    });
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      // A deleted Docker container is reported by the supervisor as a 400
      // containing Docker's 404. Preserve the gone signal so lease cleanup can
      // clear the stale providerRef instead of retrying the same dead container.
      if (/no such container/i.test(detail)) throw sandboxGoneError(computer);
      throwIfScreensFull(detail);
      if ((await this.containerRunning(computer, context)) === false) {
        // The screen died with its container: a revoke has nothing left to release, while
        // an interactive grant needs the computer booted first.
        if (!interactive) return;
        throw sandboxGoneError(computer);
      }
      throw new Error(`sandbox screen mode failed: ${res.status} ${detail}`.trim());
    }
  }

  /**
   * The supervisor's view of the container, or null when it cannot say. Only a successful
   * inspection counts: the supervisor answers 404 for any lookup failure, so that and transport
   * errors leave the caller on its previous behaviour rather than starting a recovery.
   */
  private async containerRunning(
    computer: ComputerRef,
    context: AdapterContext,
  ): Promise<boolean | null> {
    try {
      const res = await fetch(this.url(`/computers/${computer.id}`), {
        method: "GET",
        headers: this.headers(context, computer.botId),
        signal: context.signal,
      });
      if (!res.ok) {
        cancelResponseBody(res);
        return null;
      }
      const body = await readSandboxJson<{ running?: boolean }>(res, context.signal);
      return body.running === true;
    } catch (error) {
      if (context.signal.aborted) throw error;
      return null;
    }
  }

  async sendInput(
    computer: ComputerRef,
    input: ComputerInput,
    lease: ControlLeaseRef,
    context: AdapterContext,
  ): Promise<void> {
    const res = await fetch(this.url(`/computers/${computer.id}/input`), {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify({ input, leaseId: lease.leaseId }),
      signal: context.signal,
    });
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      throwIfScreensFull(detail);
      throw new Error(`sandbox input failed: ${res.status} ${detail}`.trim());
    }
  }

  async observe(computer: ComputerRef, context: AdapterContext): Promise<ComputerObservation> {
    const res = await fetch(this.url(`/computers/${computer.id}/observe`), {
      method: "POST",
      headers: this.headers(context, computer.botId),
      signal: context.signal,
    });
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      throwIfScreensFull(detail);
      throw new Error(`sandbox observation failed: ${res.status} ${detail}`.trim());
    }
    const body = await readSandboxJson<{
      image: string;
      mimeType: "image/png" | "image/jpeg";
      width: number;
      height: number;
      cursor?: { x: number; y: number };
      activeWindow?: { id: string; title?: string };
    }>(res, context.signal);
    return computerObservation(Uint8Array.from(Buffer.from(body.image, "base64")), {
      mimeType: body.mimeType,
      width: body.width,
      height: body.height,
      cursor: body.cursor,
      activeWindow: body.activeWindow,
    });
  }

  async act(computer: ComputerRef, request: ComputerActionRequest, context: AdapterContext) {
    const actions = boundedComputerActions(request.actions);
    const res = await fetch(this.url(`/computers/${computer.id}/actions`), {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify({
        actions,
        observe: request.observe,
        settleMs: clampRounded(request.settleMs ?? 0, 0, 5_000),
      }),
      signal: context.signal,
    });
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      throwIfScreensFull(detail);
      throw new Error(`sandbox action failed: ${res.status} ${detail}`.trim());
    }
    const body = await readSandboxJson<{
      completed: number;
      observation?: {
        image: string;
        mimeType: "image/png" | "image/jpeg";
        width: number;
        height: number;
        cursor?: { x: number; y: number };
        activeWindow?: { id: string; title?: string };
      };
    }>(res, context.signal);
    return {
      completed: body.completed,
      ...(body.observation
        ? {
            observation: computerObservation(
              Uint8Array.from(Buffer.from(body.observation.image, "base64")),
              body.observation,
            ),
          }
        : {}),
    };
  }

  async listFiles(
    computer: ComputerRef,
    directory: string,
    context: AdapterContext,
  ): Promise<ComputerFileEntry[]> {
    const path = normalizeWorkspacePath(directory);
    const res = await fetch(
      this.url(`/computers/${computer.id}/files?path=${encodeURIComponent(path)}&mode=list`),
      { headers: this.headers(context, computer.botId), signal: context.signal },
    );
    if (!res.ok) throw new Error(`sandbox file listing failed: ${res.status}`);
    return readSandboxJson<ComputerFileEntry[]>(res, context.signal);
  }

  async readFile(
    computer: ComputerRef,
    filePath: string,
    context: AdapterContext,
    options?: { maxBytes?: number },
  ) {
    const path = normalizeWorkspacePath(filePath);
    const maxBytes = options?.maxBytes;
    const res = await fetch(
      this.url(
        `/computers/${computer.id}/files?path=${encodeURIComponent(path)}&mode=read${maxBytes === undefined ? "" : `&maxBytes=${maxBytes}`}`,
      ),
      { headers: this.headers(context, computer.botId), signal: context.signal },
    );
    if (!res.ok) {
      const detail = await safeBody(res, context.signal);
      if (res.status === 413 && maxBytes !== undefined)
        throw new SandboxFileTooLargeError(maxBytes);
      throw new Error(`sandbox file read failed: ${res.status} ${detail}`.trim());
    }
    const body = await readSandboxJson<{ content: string }>(
      res,
      context.signal,
      encodedFileResponseLimit(maxBytes),
    );
    return Uint8Array.from(Buffer.from(body.content, "base64"));
  }

  async writeFile(computer: ComputerRef, file: PortableFile, context: AdapterContext) {
    // Krypton fork: a file larger than one chunk goes in chunks when the supervisor takes them.
    if (
      file.content.byteLength > SANDBOX_FILE_CHUNK_BYTES &&
      (await this.supportsChunkedFiles(context))
    ) {
      await this.writeChunks(computer, file, slices(file.content), context);
      return;
    }
    if (file.content.byteLength > SANDBOX_FILE_WRITE_MAX_BYTES)
      throw new Error(
        `sandbox file write failed: 413 ${file.path} is over ${SANDBOX_FILE_WRITE_MAX_BYTES / 1024 / 1024} MiB`,
      );
    const res = await fetch(this.url(`/computers/${computer.id}/files`), {
      method: "POST",
      headers: { ...this.headers(context, computer.botId), "content-type": "application/json" },
      body: JSON.stringify({
        path: normalizeWorkspacePath(file.path),
        content: Buffer.from(file.content).toString("base64"),
        executable: file.executable === true,
      }),
      signal: context.signal,
    });
    if (res.status === 413) throw new SandboxChunkedWritesUnsupportedError(file.path);
    if (!res.ok) throw new Error(`sandbox file write failed: ${res.status}`);
  }

  /**
   * Krypton fork: writes a streamed file in chunks, holding at most two chunks. A supervisor
   * older than chunked writes gets the file whole, as before, up to what it takes in one request.
   */
  async writeStreamedFile(
    computer: ComputerRef,
    file: StreamedPortableFile,
    context: AdapterContext,
  ): Promise<void> {
    if (await this.supportsChunkedFiles(context)) {
      await this.writeChunks(computer, file, file.body, context);
      return;
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of file.body) {
      size += part.byteLength;
      if (size > LEGACY_FILE_WRITE_MAX_BYTES)
        throw new SandboxChunkedWritesUnsupportedError(file.path);
      parts.push(part);
    }
    await this.writeFile(
      computer,
      { path: file.path, executable: file.executable, content: Buffer.concat(parts) },
      context,
    );
  }

  /** Krypton fork: an import whose large files may come as streams (workspace restores and moves). */
  async importStreamedWorkspace(
    computer: ComputerRef,
    files: AsyncIterable<PortableFile | StreamedPortableFile>,
    context: AdapterContext,
  ): Promise<void> {
    for await (const file of files) {
      if ("body" in file) await this.writeStreamedFile(computer, file, context);
      else await this.writeFile(computer, file, context);
    }
  }

  /**
   * True when the supervisor advertises chunked file writes. The provider lives as long as the
   * API, so only a yes is kept for good: a no is asked again after a minute (the supervisor may be
   * updated meanwhile) and a failed check on the next call.
   */
  private supportsChunkedFiles(context: AdapterContext): Promise<boolean> {
    if (this.chunkedFiles && Date.now() >= this.chunkedFilesUntil) this.chunkedFiles = undefined;
    if (!this.chunkedFiles) {
      this.chunkedFilesUntil = Number.POSITIVE_INFINITY;
      this.chunkedFiles = (async () => {
        const res = await fetch(this.url("/health"), { signal: context.signal });
        if (!res.ok) throw new Error(`sandbox health check failed: ${res.status}`);
        const body = await readSandboxJson<{ features?: unknown }>(res, context.signal, 64 * 1024);
        const supported =
          Array.isArray(body.features) && body.features.includes(SANDBOX_FILE_CHUNKS_FEATURE);
        if (!supported) this.chunkedFilesUntil = Date.now() + CHUNKED_FILES_RECHECK_MS;
        return supported;
      })().catch((error: unknown) => {
        this.chunkedFiles = undefined;
        throw error;
      });
    }
    return this.chunkedFiles;
  }

  /**
   * Sends the pieces in order; the last request carries the whole file's size and sha256, and
   * the supervisor replaces the target only when its copy matches both. Each upload has its own
   * part file, removed when the upload fails.
   */
  private async writeChunks(
    computer: ComputerRef,
    file: { path: string; executable?: boolean },
    pieces: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
    context: AdapterContext,
  ): Promise<void> {
    const upload = randomUUID();
    try {
      await this.sendChunks(computer, file, pieces, upload, context);
    } catch (error) {
      if (!(error instanceof SandboxChunkedWritesUnsupportedError))
        await this.abortChunks(computer, file.path, upload, context);
      throw error;
    }
  }

  /** Best effort: removes a failed upload's part file, even when the run was cancelled. */
  private async abortChunks(
    computer: ComputerRef,
    filePath: string,
    upload: string,
    context: AdapterContext,
  ): Promise<void> {
    const query = new URLSearchParams({
      path: normalizeWorkspacePath(filePath),
      upload,
      offset: "0",
      abort: "1",
    });
    try {
      const res = await fetch(this.url(`/computers/${computer.id}/files/chunk?${query}`), {
        method: "POST",
        headers: {
          ...this.headers(context, computer.botId),
          "content-type": "application/octet-stream",
        },
        body: new Uint8Array(0),
        signal: AbortSignal.timeout(CHUNK_ABORT_TIMEOUT_MS),
      });
      await res.body?.cancel();
    } catch {
      // The upload already failed; that error is the one the caller needs.
    }
  }

  private async sendChunks(
    computer: ComputerRef,
    file: { path: string; executable?: boolean },
    pieces: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
    upload: string,
    context: AdapterContext,
  ): Promise<void> {
    const filePath = normalizeWorkspacePath(file.path);
    const hash = createHash("sha256");
    let offset = 0;
    let held: Buffer | undefined;
    const send = async (piece: Buffer, final?: { sha256: string; size: number }) => {
      const query = new URLSearchParams({
        path: filePath,
        upload,
        offset: String(offset),
        final: final ? "1" : "0",
        executable: file.executable === true ? "1" : "0",
        ...(final ? { sha256: final.sha256, size: String(final.size) } : {}),
      });
      const res = await fetch(this.url(`/computers/${computer.id}/files/chunk?${query}`), {
        method: "POST",
        headers: {
          ...this.headers(context, computer.botId),
          "content-type": "application/octet-stream",
        },
        // Node's Buffer is a Uint8Array over an ArrayBuffer; the DOM body type cannot say so.
        body: piece as Uint8Array<ArrayBuffer>,
        signal: context.signal,
      });
      if (res.status === 404 && offset === 0) {
        // A supervisor rolled back to one without chunked writes: ask /health again next time.
        await res.body?.cancel();
        this.chunkedFiles = undefined;
        throw new SandboxChunkedWritesUnsupportedError(file.path);
      }
      if (!res.ok) {
        const detail = await safeBody(res, context.signal);
        throw new Error(`sandbox chunked file write failed: ${res.status} ${detail}`.trim());
      }
      const written = await readSandboxJson<{ size: number; sha256?: string }>(
        res,
        context.signal,
        64 * 1024,
      );
      if (written.size !== offset + piece.length)
        throw new Error(`sandbox chunked file write of ${filePath} lost bytes`);
      if (final && written.sha256 !== final.sha256)
        throw new Error(`sandbox chunked file write of ${filePath} does not match its sha256`);
      offset += piece.length;
    };
    // One piece is held back so the last one can be sent as the final chunk.
    for await (const piece of rechunk(toAsync(pieces))) {
      if (held) await send(held);
      hash.update(piece);
      held = piece;
    }
    const last = held ?? Buffer.alloc(0);
    await send(last, { sha256: hash.digest("hex"), size: offset + last.length });
  }

  /**
   * Krypton fork: a large file read one chunk at a time, until a short read ends it. Like the
   * whole-file read, it may grow by EXPORT_READ_SLACK_BYTES past the listed size and no more; a
   * file that ends up shorter than listed was rewritten during the read, so the copy fails rather
   * than mix old and new bytes.
   */
  private async *readRanges(
    computer: ComputerRef,
    filePath: string,
    listedSize: number,
    context: AdapterContext,
  ): AsyncIterable<Uint8Array> {
    const relative = encodeURIComponent(normalizeWorkspacePath(filePath));
    const limit = Math.max(0, listedSize) + EXPORT_READ_SLACK_BYTES;
    for (let offset = 0; ; ) {
      const res = await fetch(
        this.url(
          `/computers/${computer.id}/files?path=${relative}&mode=read&offset=${offset}&length=${SANDBOX_FILE_CHUNK_BYTES}`,
        ),
        { headers: this.headers(context, computer.botId), signal: context.signal },
      );
      if (!res.ok) {
        const detail = await safeBody(res, context.signal);
        throw new Error(`sandbox file read failed: ${res.status} ${detail}`.trim());
      }
      const body = await readSandboxJson<{ content: string }>(
        res,
        context.signal,
        encodedFileResponseLimit(SANDBOX_FILE_CHUNK_BYTES),
      );
      const piece = Buffer.from(body.content, "base64");
      const total = offset + piece.length;
      if (total > limit)
        throw new Error(`sandbox file ${filePath} grew past ${limit} bytes while being read`);
      if (piece.length < SANDBOX_FILE_CHUNK_BYTES && total < listedSize)
        throw new Error(`sandbox file ${filePath} shrank while being read (was it rewritten?)`);
      if (piece.length) yield piece;
      if (piece.length < SANDBOX_FILE_CHUNK_BYTES) return;
      offset = total;
    }
  }

  async *exportWorkspace(
    computer: ComputerRef,
    context: AdapterContext,
    limits?: WorkspaceExportLimits,
  ) {
    yield* this.walkWorkspace(computer, context, limits);
  }

  async importWorkspace(
    computer: ComputerRef,
    files: AsyncIterable<PortableFile>,
    context: AdapterContext,
  ) {
    for await (const file of files) {
      if (shouldSkipPortableWorkspaceFile(file.path)) continue;
      await this.writeFile(computer, file, context);
    }
  }

  async snapshot(computer: ComputerRef, _context: AdapterContext) {
    return { id: `docker-snap-${computer.id}`, createdAt: new Date().toISOString() };
  }

  async releaseScreen(computer: ComputerRef, context: AdapterContext): Promise<void> {
    if (!context.botId) return;
    // Run cancellation must not skip cleanup, but cleanup still needs its own deadline.
    const deadline = requestDeadline(SCREEN_RELEASE_TIMEOUT_MS, "sandbox screen release timed out");
    try {
      const res = await withAbort(
        fetch(this.url(`/computers/${computer.id}/screen`), {
          method: "DELETE",
          headers: {
            ...this.headers(context, computer.botId),
            ...(context.keepScreenWarm && !context.cancelRunWork && !context.signal.aborted
              ? { "x-krypton-preserve-screen": "1" }
              : {}),
          },
          signal: deadline.signal,
        }),
        deadline.signal,
      );
      if (res.ok) return;
      const body = await safeBody(res, deadline.signal);
      // 404 is only an already-missing computer. A teardown failure, including
      // one wrongly labeled 404, must stay a release failure.
      if (res.status === 404 && body.includes("computer not found")) return;
      throw new Error(`sandbox screen release failed: ${res.status} ${body}`.trim());
    } finally {
      deadline.dispose();
    }
  }

  async stop(
    computer: ComputerRef,
    context: AdapterContext,
    options?: { discardUnsaved?: boolean },
  ): Promise<void> {
    const res = await fetch(this.url(`/computers/${computer.id}/stop`), {
      method: "POST",
      headers: {
        ...this.headers(context, computer.botId),
        ...(options?.discardUnsaved ? { "x-krypton-discard-unsaved": "1" } : {}),
      },
      signal: context.signal,
    });
    if (res.ok || res.status === 404) this.unresponsive.delete(computer.id);
    // 404 means the supervisor no longer has the container, which is the state we want.
    if (!res.ok && res.status !== 404) {
      throw new Error(
        `sandbox stop failed: ${res.status} ${await safeBody(res, context.signal)}`.trim(),
      );
    }
  }

  async destroy(computer: ComputerRef, context: AdapterContext): Promise<void> {
    const res = await fetch(this.url(`/computers/${computer.id}`), {
      method: "DELETE",
      headers: this.headers(context, computer.botId),
      signal: context.signal,
    });
    if (res.ok || res.status === 404) this.unresponsive.delete(computer.id);
    if (res.ok) return;
    const body = await safeBody(res, context.signal);
    // Only the supervisor's missing-computer answer means already deleted.
    if (res.status === 404 && body.includes("computer not found")) return;
    throw new Error(`sandbox destroy failed: ${res.status} ${body}`.trim());
  }

  /** Every file the export keeps, in walk order. */
  private async *listWorkspace(
    computer: ComputerRef,
    directory: string,
    context: AdapterContext,
  ): AsyncIterable<ComputerFileEntry> {
    // The save policy also drops an unfinished chunked write's part file (Krypton fork).
    const entries = (await this.listFiles(computer, directory, context)).filter(
      (entry) => !shouldSkipPortableWorkspaceFile(entry.path, entry.kind === "dir"),
    );
    for (const entry of entries) {
      if (entry.kind === "dir") yield* this.listWorkspace(computer, entry.path, context);
      else yield entry;
    }
  }

  // Each listing and read is a command in the container, so with `limits` a home over them is
  // refused from the listing alone instead of after copying gigabytes the save then throws away.
  // The held listing is bounded by `maxFiles`; an export without limits streams as it lists.
  private async *walkWorkspace(
    computer: ComputerRef,
    context: AdapterContext,
    limits: WorkspaceExportLimits | undefined,
  ): AsyncIterable<PortableFile | StreamedPortableFile> {
    const listing = this.listWorkspace(computer, "", context);
    if (!limits) {
      yield* this.readWorkspaceFiles(computer, listing, context);
      return;
    }
    const files: ComputerFileEntry[] = [];
    let bytes = 0;
    for await (const file of listing) {
      files.push(file);
      bytes += file.size;
      if (files.length > limits.maxFiles) throw new WorkspaceTooLargeError("files");
      if (bytes > limits.maxBytes) throw new WorkspaceTooLargeError("bytes");
    }
    yield* this.readWorkspaceFiles(computer, files, context);
  }

  private async *readWorkspaceFiles(
    computer: ComputerRef,
    files: AsyncIterable<ComputerFileEntry> | Iterable<ComputerFileEntry>,
    context: AdapterContext,
  ): AsyncIterable<PortableFile | StreamedPortableFile> {
    const ranges = await this.supportsChunkedFiles(context).catch(() => false);
    const read = (batch: ComputerFileEntry[]) =>
      Promise.all(
        batch.map(
          async (file): Promise<PortableFile | StreamedPortableFile> =>
            // Krypton fork: a large file streams in chunks instead of one whole read.
            ranges && file.size > SANDBOX_FILE_CHUNK_BYTES
              ? {
                  path: file.path,
                  body: this.readRanges(computer, file.path, file.size, context),
                  executable: file.executable,
                }
              : {
                  path: file.path,
                  // The listed size lifts the generic 16 MB response cap (about 12 MB of file).
                  content: await this.readFile(computer, file.path, context, {
                    maxBytes: Math.max(0, file.size) + EXPORT_READ_SLACK_BYTES,
                  }),
                  executable: file.executable,
                },
        ),
      );
    let batch: ComputerFileEntry[] = [];
    for await (const file of files) {
      batch.push(file);
      if (batch.length < 8) continue;
      yield* await read(batch);
      batch = [];
    }
    yield* await read(batch);
  }
}

async function* toAsync<T>(items: Iterable<T> | AsyncIterable<T>): AsyncIterable<T> {
  yield* items;
}

async function* readNdjsonProcessEvents(
  res: Response,
  signal: AbortSignal,
): AsyncIterable<ProcessEvent> {
  const reader = res.body?.getReader();
  if (!reader) {
    yield { type: "stderr", data: "exec failed: empty response\n" };
    yield { type: "exit", code: 1 };
    return;
  }
  const decoder = new TextDecoder();
  let buffer = "";
  let bytes = 0;
  let sawExit = false;
  try {
    while (!sawExit) {
      if (signal.aborted) throw signal.reason ?? new Error("command aborted");
      const { done, value } = await withAbort(reader.read(), signal);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_SANDBOX_SUCCESS_RESPONSE_BYTES) {
        yield { type: "stderr", data: "exec failed: response too large\n" };
        yield { type: "exit", code: 1 };
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      const parsed = takeProcessLines(buffer);
      buffer = parsed.rest;
      for (const event of parsed.events) {
        if (event.type === "exit") sawExit = true;
        yield event;
      }
    }
    buffer += decoder.decode();
    if (!sawExit && buffer.trim()) {
      const parsed = takeProcessLines(`${buffer}\n`);
      for (const event of parsed.events) {
        if (event.type === "exit") sawExit = true;
        yield event;
      }
    }
    if (!sawExit) yield { type: "exit", code: 1 };
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function takeProcessLines(buffer: string): { events: ProcessEvent[]; rest: string } {
  const lines = buffer.split("\n");
  const rest = lines.pop() ?? "";
  const events: ProcessEvent[] = [];
  for (const line of lines) {
    const event = parseProcessLine(line);
    if (event) events.push(event);
  }
  return { events, rest };
}

function parseProcessLine(line: string): ProcessEvent | undefined {
  const trimmed = line.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { type: "stderr", data: `${trimmed}\n` };
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const record = parsed as { type?: unknown; data?: unknown; code?: unknown };
  if (record.type === "stdout" && typeof record.data === "string") {
    return { type: "stdout", data: record.data };
  }
  if (record.type === "stderr" && typeof record.data === "string") {
    return { type: "stderr", data: record.data };
  }
  if (record.type === "exit" && typeof record.code === "number" && Number.isFinite(record.code)) {
    return { type: "exit", code: record.code };
  }
  return undefined;
}

/** The supervisor refuses a screen with this text when a Team Computer has reached its screen cap. */
function throwIfScreensFull(detail: string): void {
  if (!/cannot allocate another screen/i.test(detail)) return;
  const limit = /\(limit (\d+)\)/i.exec(detail)?.[1];
  throw new ComputerScreenUnavailableError(limit ? Number(limit) : null);
}
