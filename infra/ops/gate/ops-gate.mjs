// Modified for the Krypton fork, October 2026: operator SSH gate.
// ops-gate gives the owner's bots full shell access to the servers in its ssh_config through the
// app's remote MCP support, the same as running `ssh <alias> <command>` by hand. The SSH key and
// the pinned host keys never leave this container; bots only see command output. Every call is
// written to the audit log before it runs. It listens only on the internal ops network shared
// with api and worker, so bot computers cannot reach it. Dependency-free, runs on the app image.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  bearerMatches,
  HttpError,
  keyReader,
  PROTOCOL_VERSIONS,
  readBody,
  send,
  toolText,
} from "../../memory/gate/gate.mjs";

const OUTPUT_LIMIT = 256 * 1024;
const DEFAULT_TIMEOUT_S = 120;
const MAX_TIMEOUT_S = 1800;
const MAX_COMMAND = 100_000;
const MAX_FILE = 5 * 1024 * 1024;

/** Host blocks of an ssh_config; a "# text" line directly above "Host x" describes the server. */
export function parseServers(text) {
  const servers = [];
  let note = "";
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#")) {
      note = line.replace(/^#+\s*/, "");
      continue;
    }
    const match = /^(\S+)\s+(.+)$/.exec(line);
    if (match?.[1].toLowerCase() === "host") {
      current = /[\s*?!]/.test(match[2])
        ? null
        : { name: match[2], host: match[2], user: "", note };
      if (current) servers.push(current);
    } else if (current && match?.[1].toLowerCase() === "hostname") {
      current.host = match[2];
    } else if (current && match?.[1].toLowerCase() === "user") {
      current.user = match[2];
    }
    note = "";
  }
  return servers;
}

const quote = (value) => `'${value.replace(/'/g, `'\\''`)}'`;

/** `ssh -F <config> <server> <command>` with a hard timeout and capped output. */
export function runSsh({ ssh = "ssh", configPath, server, command, input, timeoutS }) {
  // ssh may be [program, ...leading args] (tests run a fake ssh through node).
  const [program, ...lead] = [ssh].flat();
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(
      program,
      [...lead, "-F", configPath, "-T", "-o", "BatchMode=yes", "--", server, command],
      {
        stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      },
    );
    const chunks = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let truncated = false;
    for (const name of ["stdout", "stderr"]) {
      child[name].on("data", (chunk) => {
        const room = OUTPUT_LIMIT - sizes[name];
        if (room > 0) chunks[name].push(chunk.subarray(0, room));
        if (chunk.length > room) truncated = true;
        sizes[name] += chunk.length;
      });
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutS * 1000);
    if (input !== undefined) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(input);
    }
    const finish = (code, error) => {
      clearTimeout(timer);
      resolve({
        code,
        error,
        timedOut,
        truncated,
        ms: Date.now() - started,
        stdout: Buffer.concat(chunks.stdout).toString("utf8"),
        stderr: Buffer.concat(chunks.stderr).toString("utf8"),
      });
    };
    child.on("error", (error) => finish(null, error.message));
    child.on("close", (code) => finish(code, undefined));
  });
}

function describeRun(result) {
  const status = result.timedOut
    ? "timed out (killed)"
    : result.error
      ? `could not start ssh: ${result.error}`
      : `exit ${result.code}`;
  const parts = [`${status} · ${(result.ms / 1000).toFixed(1)}s`];
  if (result.stdout) parts.push(`--- stdout ---\n${result.stdout}`);
  if (result.stderr) parts.push(`--- stderr ---\n${result.stderr}`);
  if (result.truncated) parts.push(`(output truncated at ${OUTPUT_LIMIT / 1024} KiB per stream)`);
  return toolText(parts.join("\n"), result.timedOut || Boolean(result.error));
}

function toolsFor(servers) {
  const server = {
    type: "string",
    enum: servers.map((entry) => entry.name),
    description: "Server alias from list_servers.",
  };
  return [
    {
      name: "list_servers",
      description:
        "List the servers this gate can reach, with address, login and what each one is.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
    {
      name: "run",
      description:
        "Run a shell command on a server over SSH, exactly like `ssh <server> <command>`. Full shell " +
        "(pipes, sudo, docker, git, artisan); no TTY. Returns exit code, stdout and stderr.",
      inputSchema: {
        type: "object",
        properties: {
          server,
          command: { type: "string", minLength: 1, maxLength: MAX_COMMAND },
          timeoutSeconds: {
            type: "integer",
            minimum: 1,
            maximum: MAX_TIMEOUT_S,
            default: DEFAULT_TIMEOUT_S,
            description: "Kill the command after this long (long deploys and test runs: raise it).",
          },
        },
        required: ["server", "command"],
        additionalProperties: false,
      },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    {
      name: "write_file",
      description:
        "Write text to a file on a server, replacing its content in place (same inode, so single-file " +
        "bind mounts keep working). Back the file up with `run` first when it matters.",
      inputSchema: {
        type: "object",
        properties: {
          server,
          path: { type: "string", minLength: 1, maxLength: 4096, description: "Absolute path." },
          content: { type: "string", maxLength: MAX_FILE },
          mode: {
            type: "string",
            pattern: "^[0-7]{3,4}$",
            description: "Optional chmod, e.g. 0644.",
          },
        },
        required: ["server", "path", "content"],
        additionalProperties: false,
      },
      annotations: { destructiveHint: true },
    },
  ];
}

export function createOpsGate({
  opsDir,
  auditDir,
  readToken,
  ssh = "ssh",
  maxBodyBytes = 8 * 1024 * 1024,
  log = console.log,
}) {
  const configPath = join(opsDir, "ssh_config");
  const servers = () => parseServers(readFileSync(configPath, "utf8"));
  // The audit line is written before anything runs; if it cannot be written, nothing runs.
  const audit = (entry) =>
    appendFileSync(
      join(auditDir, "audit.jsonl"),
      `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`,
    );

  async function callTool(params) {
    const args = params?.arguments ?? {};
    const known = servers();
    if (params.name === "list_servers") {
      const lines = known.map(
        (s) => `${s.name}\t${s.user ? `${s.user}@` : ""}${s.host}\t${s.note}`,
      );
      return toolText(lines.join("\n") || "No servers configured.");
    }
    if (!known.some((entry) => entry.name === args.server)) {
      return toolText(`Unknown server. Use one of: ${known.map((s) => s.name).join(", ")}`, true);
    }
    if (params.name === "run") {
      const command = typeof args.command === "string" ? args.command : "";
      const timeoutS = args.timeoutSeconds ?? DEFAULT_TIMEOUT_S;
      if (!command.trim() || command.length > MAX_COMMAND)
        return toolText("command is required.", true);
      if (!Number.isInteger(timeoutS) || timeoutS < 1 || timeoutS > MAX_TIMEOUT_S) {
        return toolText(`timeoutSeconds must be 1 to ${MAX_TIMEOUT_S}.`, true);
      }
      audit({ tool: "run", server: args.server, command, timeoutS });
      const result = await runSsh({ ssh, configPath, server: args.server, command, timeoutS });
      audit({
        tool: "run",
        server: args.server,
        done: true,
        code: result.code,
        timedOut: result.timedOut,
        ms: result.ms,
      });
      return describeRun(result);
    }
    // write_file
    const path = typeof args.path === "string" ? args.path : "";
    if (!path.startsWith("/") || typeof args.content !== "string") {
      return toolText("path must be absolute and content a string.", true);
    }
    if (args.mode !== undefined && !/^[0-7]{3,4}$/.test(String(args.mode)))
      return toolText("mode must be octal.", true);
    const command = `cat > ${quote(path)}${args.mode ? ` && chmod ${args.mode} ${quote(path)}` : ""}`;
    audit({
      tool: "write_file",
      server: args.server,
      path,
      bytes: Buffer.byteLength(args.content),
      mode: args.mode,
    });
    const result = await runSsh({
      ssh,
      configPath,
      server: args.server,
      command,
      input: args.content,
      timeoutS: 120,
    });
    audit({
      tool: "write_file",
      server: args.server,
      done: true,
      code: result.code,
      ms: result.ms,
    });
    return describeRun(result);
  }

  async function handleRpc(message) {
    const id = message?.id ?? null;
    const reply = (result) => ({ jsonrpc: "2.0", id, result });
    const fail = (code, text) => ({ jsonrpc: "2.0", id, error: { code, message: text } });
    if (
      Array.isArray(message) ||
      message?.jsonrpc !== "2.0" ||
      typeof message.method !== "string"
    ) {
      return fail(-32600, "Invalid Request");
    }
    if (!("id" in message)) return null;
    switch (message.method) {
      case "initialize": {
        const requested = message.params?.protocolVersion;
        return reply({
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "krypton-ops", version: "1.0.0" },
          instructions:
            "Shell access to the owner's servers. Read the server's rules before changing anything, " +
            "back up before you edit, verify after. The owner runs server and production deletes.",
        });
      }
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: toolsFor(servers()) });
      case "tools/call":
        if (!["list_servers", "run", "write_file"].includes(message.params?.name)) {
          return fail(-32602, `Unknown tool: ${message.params?.name}`);
        }
        try {
          return reply(await callTool(message.params));
        } catch (error) {
          return reply(
            toolText(`Gate error: ${error instanceof Error ? error.message : String(error)}`, true),
          );
        }
      default:
        return fail(-32601, "Method not found");
    }
  }

  async function route(req, res, url) {
    if (url.pathname === "/healthz") return send(res, 200, "ok\n");
    const token = readToken();
    if (!token) return send(res, 503, { error: "Gate token missing" });
    if (!bearerMatches(req.headers.authorization, token)) {
      return send(
        res,
        401,
        { error: "Unauthorized" },
        { "www-authenticate": 'Bearer realm="krypton-ops"' },
      );
    }
    if (url.pathname !== "/mcp") return send(res, 404, { error: "Not found" });
    if (req.method !== "POST") return send(res, 405, { error: "Use POST" }, { allow: "POST" });
    let message;
    try {
      message = JSON.parse((await readBody(req, maxBodyBytes)).toString("utf8"));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      return send(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
    }
    const reply = await handleRpc(message);
    return reply ? send(res, 200, reply) : send(res, 202);
  }

  return async (req, res) => {
    const started = Date.now();
    let path = "-";
    try {
      const url = new URL(req.url ?? "/", "http://gate");
      path = url.pathname;
      await route(req, res, url);
    } catch (error) {
      if (!res.headersSent) {
        error instanceof HttpError
          ? send(res, error.status, { error: error.message }, { connection: "close" })
          : send(res, 500, { error: "Gate error" });
      }
    } finally {
      log(`${req.method} ${path} ${res.statusCode} ${Date.now() - started}ms`);
    }
  };
}

export function start(env = process.env) {
  const opsDir = env.OPS_DIR ?? "/ops";
  const server = createServer(
    createOpsGate({
      opsDir,
      auditDir: env.OPS_AUDIT_DIR ?? "/var/log/ops-gate",
      readToken: keyReader(join(opsDir, "token")),
    }),
  );
  server.headersTimeout = 20_000;
  // Long deploys run inside one tools/call request.
  server.requestTimeout = (MAX_TIMEOUT_S + 60) * 1000;
  server.listen(Number(env.GATE_PORT ?? 8788), "0.0.0.0");
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
