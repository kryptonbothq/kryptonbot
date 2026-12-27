// Modified for the Krypton fork, October 2026: application identity and runtime namespace; command output cap.
import { randomUUID } from "node:crypto";
import { deadlineSignal, withAbort } from "@krypton/core";
import { BoundedCommandOutput } from "@krypton/core/node/sandbox-command";
import type Docker from "dockerode";
import type { z } from "zod";
import { warnNearLimits } from "./computer-limits.js";
import type { computerActionSchema, DockerStreamChunk } from "./supervisor-logic.js";
import {
  containerActionSteps,
  createDockerStreamDemuxer,
  demuxDockerStream,
  parseObservation,
  sandboxCommandTimedOut,
  sandboxTimeoutCommand,
} from "./supervisor-logic.js";

/**
 * The API reads at most this much of a command's answer (MAX_SANDBOX_SUCCESS_RESPONSE_BYTES).
 * Past it the command's stream is dropped: one bot printing forever (`yes`, `cat` of a huge
 * file) must never grow this shared process until it is OOM-killed.
 */
export const MAX_COMMAND_OUTPUT_BYTES = 16 * 1024 * 1024;
/** Default read size when the caller names none: what the API accepts as base64. */
export const DEFAULT_READ_MAX_BYTES = (MAX_COMMAND_OUTPUT_BYTES / 4) * 3;
// Each UTF-16 unit encodes to at most three UTF-8 bytes. Leave room for the marker and timeout note.
const STREAM_OUTPUT_HALF_CHARS = Math.floor((1024 * 1024 - 128) / 6);

const FILE_TIMEOUT_MS = 30_000;

interface ContainerCommandOptions {
  /** Output allowance in bytes (stdout plus stderr). Default MAX_COMMAND_OUTPUT_BYTES. */
  maxOutputBytes?: number;
  /** Stops reading (the caller went away) without attaching stdin, unlike `signal`. */
  cancel?: AbortSignal;
  workingDir?: string;
  env?: string[];
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Written to stdin without closing it; requires `signal`, whose abort closes stdin. */
  stdin?: string;
  /** File writes need EOF before the helper can finish. */
  fileInput?: Buffer;
  /** Live output, including the timeout note. A pending callback holds the Docker reader. */
  onOutput?: (chunk: DockerStreamChunk) => void | Promise<void>;
}

interface ContainerCommandResult {
  stdout: string;
  stderr: string;
  code: number;
}

export async function runContainerCommand(
  container: Docker.Container,
  argv: string[],
  options: ContainerCommandOptions = {},
): Promise<ContainerCommandResult> {
  try {
    const result = await execContainerCommand(container, argv, options);
    if (result.code !== 0) warnNearLimits(container);
    return result;
  } catch (error) {
    warnNearLimits(container);
    throw error;
  }
}

async function execContainerCommand(
  container: Docker.Container,
  argv: string[],
  options: ContainerCommandOptions = {},
): Promise<ContainerCommandResult> {
  if (options.stdin !== undefined && !options.signal) throw new Error("stdin requires a signal");
  const { onOutput, signal } = options;
  signal?.throwIfAborted();
  const timeoutMs = options.timeoutMs;
  const completionMarker = timeoutMs
    ? `/tmp/krypton-command-${randomUUID()}.completed-124`
    : undefined;
  const command =
    completionMarker && timeoutMs !== undefined
      ? sandboxTimeoutCommand(argv, timeoutMs, completionMarker)
      : argv;
  const exec = await container.exec({
    Cmd: command,
    abortSignal: signal,
    AttachStdout: true,
    AttachStderr: true,
    ...(options.signal ? { AttachStdin: true } : {}),
    WorkingDir: options.workingDir ?? "/home/krypton",
    Env: options.env ?? [
      "DISPLAY=:1",
      "HOME=/home/krypton",
      "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    ],
  });
  signal?.throwIfAborted();
  const stream = await exec.start({ hijack: true, stdin: Boolean(signal), abortSignal: signal });
  // `signal` also closes stdin; `cancel` only stops reading (the caller went away).
  const stops = [options.signal, options.cancel].filter((s): s is AbortSignal => Boolean(s));
  const throwIfStopped = () => stops.find((stop) => stop.aborted)?.throwIfAborted();
  const maxOutputBytes = options.maxOutputBytes ?? MAX_COMMAND_OUTPUT_BYTES;
  // The page helper watches stdin EOF and exits even inside a blocked CDP call.
  const onAbort = () => stream.destroy();
  for (const stop of stops) stop.addEventListener("abort", onAbort, { once: true });
  // Krypton fork: past the allowance the stream is dropped and the command answers an error.
  async function* readChunks(): AsyncGenerator<Buffer> {
    let total = 0;
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += bytes.length;
      if (total > maxOutputBytes) {
        stream.destroy();
        throw new Error(`command output exceeded ${maxOutputBytes} bytes (exceeds the byte limit)`);
      }
      yield bytes;
    }
  }
  let output: { stdout: string; stderr: string };
  try {
    if (stops.some((stop) => stop.aborted)) {
      onAbort();
      throwIfStopped();
    }
    if (options.fileInput !== undefined) stream.end(options.fileInput);
    else if (options.stdin !== undefined) stream.write(options.stdin);
    if (onOutput) {
      const captured = {
        stdout: new BoundedCommandOutput(STREAM_OUTPUT_HALF_CHARS),
        stderr: new BoundedCommandOutput(STREAM_OUTPUT_HALF_CHARS),
      };
      const demuxer = createDockerStreamDemuxer();
      const emit = async (pieces: DockerStreamChunk[]) => {
        for (const piece of pieces) {
          if (!piece.data) continue;
          captured[piece.stream].append(piece.data);
          await onOutput(piece);
        }
      };
      for await (const chunk of readChunks()) {
        await emit(demuxer.push(chunk));
      }
      await emit(demuxer.finish());
      output = { stdout: captured.stdout.text(), stderr: captured.stderr.text() };
    } else {
      const chunks: Buffer[] = [];
      for await (const chunk of readChunks()) {
        chunks.push(chunk);
      }
      output = demuxDockerStream(Buffer.concat(chunks));
    }
    // A destroyed stream can end without an error.
    throwIfStopped();
  } catch (error) {
    throwIfStopped();
    throw error;
  } finally {
    for (const stop of stops) stop.removeEventListener("abort", onAbort);
  }
  const inspect = await exec.inspect({ abortSignal: signal });
  signal?.throwIfAborted();
  const code = inspect.ExitCode ?? 0;
  const completedWithExit124 =
    code === 124 && completionMarker
      ? await consumeCompletionMarker(container, completionMarker, signal)
      : false;
  const timedOut = sandboxCommandTimedOut(code, completedWithExit124);
  if (timedOut) {
    const separator = output.stderr && !output.stderr.endsWith("\n") ? "\n" : "";
    const note = `${separator}command timed out after ${timeoutMs} ms\n`;
    await onOutput?.({ stream: "stderr", data: note });
    output.stderr += note;
  }
  return { ...output, code };
}

async function consumeCompletionMarker(
  container: Docker.Container,
  marker: string,
  signal?: AbortSignal,
) {
  const result = await runContainerCommand(
    container,
    ["sh", "-c", 'if [ -f "$0" ]; then rm -f "$0"; exit 0; fi; exit 1', marker],
    { signal },
  );
  return result.code === 0;
}

export async function applyContainerActions(
  container: Docker.Container,
  actions: Array<z.infer<typeof computerActionSchema>>,
  display = ":1",
  browserProfile?: string,
) {
  const script = [
    "import json, subprocess, sys, time",
    "for step in json.loads(sys.argv[1]):",
    "  if 'waitMs' in step: time.sleep(step['waitMs'] / 1000)",
    "  else:",
    "    result = subprocess.run(step['argv'])",
    "    if result.returncode: sys.exit(result.returncode)",
  ].join("\n");
  const result = await runContainerCommand(container, [
    "/usr/bin/python3",
    "-I",
    "-c",
    script,
    JSON.stringify(containerActionSteps(actions, display, browserProfile)),
  ]);
  if (result.code !== 0) throw new Error(result.stderr || "computer action failed");
}

export async function observeContainer(container: Docker.Container, display = ":1") {
  const command = [
    "set -e",
    `export DISPLAY=${display}`,
    'printf "GEOM %s\\n" "$(xdotool getdisplaygeometry 2>/dev/null || echo 1280 800)"',
    'printf "CURSOR %s\\n" "$(xdotool getmouselocation --shell 2>/dev/null | tr "\\n" " " || true)"',
    'wid="$(xdotool getactivewindow 2>/dev/null || true)"',
    'printf "WINDOW %s\\n" "$wid"',
    'printf "TITLE %s\\n" "$(test -n "$wid" && xdotool getwindowname "$wid" 2>/dev/null || true)"',
    'printf "IMAGE "',
    "import -window root png:- 2>/dev/null | base64 -w0",
    'printf "\\n"',
  ].join("; ");
  const result = await runContainerCommand(container, ["bash", "-lc", command]);
  if (result.code !== 0) throw new Error(result.stderr || "screen capture failed");
  return parseObservation(result.stdout);
}

export function runFileHelper(
  container: Docker.Container,
  script: string,
  args: string[],
  signal: AbortSignal,
  options: { fileInput?: Buffer; maxOutputBytes?: number } = {},
) {
  const deadline = deadlineSignal(FILE_TIMEOUT_MS + 2_000, signal);
  const result = runContainerCommand(container, ["/usr/bin/python3", "-I", "-c", script, ...args], {
    ...options,
    timeoutMs: FILE_TIMEOUT_MS,
    signal: deadline,
  });
  return withAbort(result, deadline);
}

export async function writeContainerFile(
  container: Docker.Container,
  target: string,
  content: Buffer,
  signal: AbortSignal,
  executable = false,
): Promise<void> {
  const script = [
    "import os, sys",
    "target = sys.argv[1]",
    "os.makedirs(os.path.dirname(target), exist_ok=True)",
    "with open(target, 'wb') as f: f.write(sys.stdin.buffer.read())",
    `os.chmod(target, ${executable ? "0o700" : "0o600"})`,
  ].join("\n");
  const result = await runFileHelper(container, script, [target], signal, {
    fileInput: content,
    maxOutputBytes: 64 * 1024,
  });
  if (result.code !== 0) throw new Error(result.stderr || result.stdout || "file write failed");
}

export function readContainerFile(
  container: Docker.Container,
  target: string,
  limit: number,
  signal: AbortSignal,
) {
  const script = [
    "import base64, sys",
    "target, limit = sys.argv[1], int(sys.argv[2])",
    "with open(target, 'rb') as source:",
    "  content = source.read(limit + 1)",
    "if len(content) > limit: sys.exit(42)",
    "sys.stdout.write(base64.b64encode(content).decode())",
  ].join("\n");
  return runFileHelper(container, script, [target, String(limit)], signal, {
    maxOutputBytes: Math.ceil(limit / 3) * 4 + 1024 * 1024,
  });
}

/**
 * Krypton fork: a stdin exec that hangs gives up after this, so it frees its request and buffer.
 * Long enough for a final chunk to sha256 a very large file on a slow disk.
 */
const CONTAINER_STDIN_TIMEOUT_MS = 10 * 60_000;

/** Runs argv in the container with `input` as its whole stdin. */
export async function runContainerStdin(
  container: Docker.Container,
  argv: string[],
  input: Buffer,
): Promise<{ stdout: string; stderr: string; code: number }> {
  const exec = await container.exec({
    Cmd: argv,
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    WorkingDir: "/home/krypton",
    Env: ["HOME=/home/krypton"],
  });
  const stream = await exec.start({ hijack: true, stdin: true });
  const chunks: Buffer[] = [];
  stream.on("data", (data: Buffer) => chunks.push(data));
  stream.end(input);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      stream.destroy();
      reject(new Error("container command timed out"));
    }, CONTAINER_STDIN_TIMEOUT_MS);
    stream.on("end", () => {
      clearTimeout(timer);
      resolve();
    });
    stream.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  const inspect = await exec.inspect();
  const output = demuxDockerStream(Buffer.concat(chunks));
  return { stdout: output.stdout, stderr: output.stderr, code: inspect.ExitCode ?? 0 };
}
