// Modified for the Krypton fork, October 2026: operator SSH gate.
// Run with: node --test infra/ops/gate/ops-gate.test.mjs
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { createOpsGate, parseServers } from "./ops-gate.mjs";

const TOKEN = "ops_test_token_0123456789";
const SSH_CONFIG = `# Mail hub
Host MailHub
  HostName 203.0.113.10
  User root

Host Relay
  HostName 198.51.100.20
  User ubuntu

Host *
  IdentityFile /ops/id_ed25519
`;
// Stands in for ssh: echoes its arguments and stdin, or misbehaves on request.
const FAKE_SSH = `
const args = process.argv.slice(2);
const command = args.at(-1);
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  if (command.includes("hang")) return setTimeout(() => {}, 60_000);
  process.stdout.write(JSON.stringify({ args, input }));
  if (command.includes("fail")) {
    process.stderr.write("boom");
    process.exit(3);
  }
});
`;

let dir;
let opsDir;
let auditDir;
let token = TOKEN;
let gate;
let base;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "ops-gate-"));
  opsDir = join(dir, "ops");
  auditDir = join(dir, "audit");
  mkdirSync(opsDir);
  writeFileSync(join(opsDir, "ssh_config"), SSH_CONFIG);
  writeFileSync(join(dir, "fake-ssh.mjs"), FAKE_SSH);
  const handler = createOpsGate({
    opsDir,
    auditDir,
    readToken: () => token,
    ssh: [process.execPath, join(dir, "fake-ssh.mjs")],
    log: () => {},
  });
  gate = createServer(handler).listen(0, "127.0.0.1");
  await once(gate, "listening");
  base = `http://127.0.0.1:${gate.address().port}`;
});

after(() => {
  gate.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  token = TOKEN;
  rmSync(auditDir, { recursive: true, force: true });
  mkdirSync(auditDir);
});

const auth = { authorization: `Bearer ${TOKEN}` };
const rpc = async (message) =>
  (
    await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify(message),
    })
  ).json();
const call = async (name, args) =>
  (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }))
    .result;
const auditLines = () =>
  readFileSync(join(auditDir, "audit.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

test("parses named hosts with their notes and skips wildcards", () => {
  assert.deepEqual(parseServers(SSH_CONFIG), [
    { name: "MailHub", host: "203.0.113.10", user: "root", note: "Mail hub" },
    { name: "Relay", host: "198.51.100.20", user: "ubuntu", note: "" },
  ]);
});

test("refuses missing or wrong tokens and reports 503 without one", async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  for (const headers of [{}, { authorization: "Bearer nope" }, { authorization: TOKEN }]) {
    const response = await fetch(`${base}/mcp`, { method: "POST", headers, body: "{}" });
    assert.equal(response.status, 401);
  }
  token = "";
  assert.equal(
    (await fetch(`${base}/mcp`, { method: "POST", headers: auth, body: "{}" })).status,
    503,
  );
});

test("speaks MCP and lists the configured servers", async () => {
  const init = await rpc({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18" },
  });
  assert.equal(init.result.serverInfo.name, "krypton-ops");
  const { tools } = (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result;
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["list_servers", "run", "write_file"],
  );
  assert.deepEqual(tools[1].inputSchema.properties.server.enum, ["MailHub", "Relay"]);
  const listed = await call("list_servers", {});
  assert.match(listed.content[0].text, /MailHub\troot@203.0.113.10\tMail hub/);
  assert.equal((await fetch(`${base}/mcp`, { headers: auth })).status, 405);
});

test("run passes the command to ssh with the gate's config and audits before and after", async () => {
  const result = await call("run", { server: "Relay", command: "uptime && df -h /" });
  assert.equal(result.isError, undefined);
  assert.match(result.content[0].text, /^exit 0/);
  const echoed = JSON.parse(result.content[0].text.split("--- stdout ---\n")[1]);
  assert.deepEqual(echoed.args, [
    "-F",
    join(opsDir, "ssh_config"),
    "-T",
    "-o",
    "BatchMode=yes",
    "--",
    "Relay",
    "uptime && df -h /",
  ]);
  const [start, done] = auditLines();
  assert.equal(start.command, "uptime && df -h /");
  assert.equal(done.code, 0);
});

test("reports failures, exit codes and stderr", async () => {
  const result = await call("run", { server: "Relay", command: "fail" });
  assert.match(result.content[0].text, /^exit 3/);
  assert.match(result.content[0].text, /--- stderr ---\nboom/);
});

test("kills commands that outlive their timeout", async () => {
  const result = await call("run", { server: "Relay", command: "hang", timeoutSeconds: 1 });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^timed out/);
  assert.equal(auditLines()[1].timedOut, true);
});

test("refuses unknown servers and bad arguments without running anything", async () => {
  assert.equal((await call("run", { server: "unknown-host", command: "id" })).isError, true);
  assert.equal(
    (await call("run", { server: "Relay", command: "id", timeoutSeconds: 9999 })).isError,
    true,
  );
  assert.equal(
    (await call("write_file", { server: "Relay", path: "etc/x", content: "" })).isError,
    true,
  );
  assert.equal(
    (await call("write_file", { server: "Relay", path: "/x", content: "", mode: "u+x" })).isError,
    true,
  );
  const unknown = await rpc({
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: { name: "shell" },
  });
  assert.equal(unknown.error.code, -32602);
  assert.throws(() => readFileSync(join(auditDir, "audit.jsonl")));
});

test("write_file streams content to a quoted path in place", async () => {
  const result = await call("write_file", {
    server: "MailHub",
    path: "/etc/it's.conf",
    content: "a=1\n",
    mode: "0640",
  });
  const echoed = JSON.parse(result.content[0].text.split("--- stdout ---\n")[1]);
  assert.equal(echoed.args.at(-1), `cat > '/etc/it'\\''s.conf' && chmod 0640 '/etc/it'\\''s.conf'`);
  assert.equal(echoed.input, "a=1\n");
  assert.equal(auditLines()[0].bytes, 4);
});

test("runs nothing when the audit log cannot be written", async () => {
  rmSync(auditDir, { recursive: true, force: true });
  const result = await call("run", { server: "Relay", command: "id" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /^Gate error/);
});
