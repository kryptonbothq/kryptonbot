// Added for the Krypton fork, November 2026: Mailbux Management API on the Mailbux gateway.
// Run with: node --test infra/mailbux/management.test.mjs
// Mailbux and the Krypton api are fakes: no test reaches either.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import {
  ALWAYS_ASK_TOOL_NAMES,
  DELETE_TOOL_NAMES,
  MANAGEMENT_TOOLS,
  parseManagementCredential,
} from "./management.mjs";
import { createMailboxServer } from "./server.mjs";
import { LIMITS, validate } from "./shared.mjs";

const TOKEN = "mbx_live_0123456789abcdefSECRET";
const APP_SECRET = "app-pass-SECRET-9999";
const API = "https://dash.mailbux.com/api/v1";
const KRYPTON = "http://api.internal:3000";
const credential = (extra = {}) =>
  `Bearer ${Buffer.from(JSON.stringify({ token: TOKEN, spaceId: "sp1", userId: "u1", ...extra })).toString("base64url")}`;
const AUTH = credential();

let requests;
let logs;
let now = 1_800_000_000_000;
let mailboxStatus;
let attachStatuses;
let sessionStatus;
let sessionError;
let apiDown;

const json = (status, body) => Response.json(body, { status });

/** Fake Mailbux (dash.mailbux.com) and fake Krypton api, by URL. */
async function fakeFetch(url, init = {}) {
  const href = String(url);
  const body = init.body ? JSON.parse(init.body) : undefined;
  requests.push({ url: href, method: init.method ?? "GET", headers: init.headers, body });
  if (href.startsWith(KRYPTON)) {
    if (apiDown) throw new Error("network");
    const status = attachStatuses.shift() ?? 200;
    if (status === 409) return json(409, { ok: false, reason: "limit" });
    if (status !== 200) return json(status, { ok: false, reason: "unavailable" });
    return json(200, { ok: true, count: 3 });
  }
  if (!href.startsWith(API)) throw new Error(`unexpected host ${href}`);
  if (init.headers.authorization !== `Bearer ${TOKEN}`)
    return json(401, { error: { code: "unauthorized" } });
  if (href.endsWith("/mail/session")) {
    if (sessionError) throw new Error("network");
    if (sessionStatus !== 200)
      return json(sessionStatus, {
        error: { code: sessionStatus === 403 ? "api_unavailable" : "x" },
      });
    return json(200, {
      primaryAccounts: { "urn:ietf:params:jmap:mail": "acct-mgmt" },
      accounts: { "acct-mgmt": {} },
    });
  }
  if (href.endsWith("/mail")) {
    const responses = body.methodCalls.map(([name, args, id]) => {
      if (name.endsWith("/query")) return [name, { ids: ["a"] }, id];
      if (name === "x:Domain/get")
        return [
          name,
          { list: [{ id: "d1", name: "acme.io", isEnabled: true, secretStuff: "no" }] },
          id,
        ];
      if (name === "x:Account/get")
        return [
          name,
          {
            list: [
              {
                id: args.ids?.[0] ?? "m1",
                emailAddress: "bot@acme.io",
                name: "bot",
                domainId: "d1",
                quotas: { maxDiskQuota: 1073741824 },
                usedDiskQuota: 5,
                credentials: { 0: { secret: "HASH" } },
              },
            ],
          },
          id,
        ];
      if (name === "x:MailingList/get")
        return [
          name,
          {
            list: [
              {
                id: "l1",
                name: "news",
                domainId: "d1",
                emailAddress: "news@acme.io",
                recipients: { "a@x.io": true, "b@x.io": true },
                secretStuff: "no",
              },
            ],
          },
          id,
        ];
      if (name === "x:AppPassword/get")
        return [name, { list: [{ id: "p1", description: "Krypton bot", secret: "LEAK" }] }, id];
      if (name === "x:Account/set" && args.create)
        return [
          name,
          mailboxStatus === "exists"
            ? { notCreated: { m: { type: "primaryKeyViolation" } } }
            : { created: { m: { id: "m1" } } },
          id,
        ];
      if (name === "x:AppPassword/set" && args.create)
        return [name, { created: { p: { id: "p1", secret: APP_SECRET } } }, id];
      if (name === "x:DkimSignature/set" && args.create)
        return [name, { created: { k: { id: "k9", publicKey: "PUBKEY" } } }, id];
      if (name.endsWith("/set"))
        return [
          name,
          {
            created: { d: { id: "new1" }, l: { id: "new2", emailAddress: "news@acme.io" } },
            updated: {},
            destroyed: ["x"],
          },
          id,
        ];
      return [name, { list: [] }, id];
    });
    return json(200, { methodResponses: responses });
  }
  if (href.includes("/forwarders")) {
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    const row = (extra = {}) => ({
      id: 501,
      domain_id: "dom_1",
      source_address: "a@acme.io",
      destination_addresses: ["b@acme.io"],
      mode: "copy",
      enabled: true,
      status: "active",
      comment: "",
      updated_at: "x",
      ...extra,
    });
    if (init.method === "POST" || init.method === "PUT")
      return json(init.method === "POST" ? 201 : 200, {
        data: row({
          source_address: body.source,
          destination_addresses: body.destinations,
          mode: body.mode,
          status: "sync_pending",
        }),
      });
    return json(200, { data: href.endsWith("/forwarders") ? [row()] : row() });
  }
  return json(404, {});
}

let server;
let base;
before(async () => {
  server = createServer(
    createMailboxServer({
      fetchFn: fakeFetch,
      log: (line) => logs.push(line),
      now: () => now,
      apiUrl: KRYPTON,
    }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  requests = [];
  logs = [];
  mailboxStatus = "ok";
  attachStatuses = [];
  sessionStatus = 200;
  sessionError = false;
  apiDown = false;
  now += 4 * 3_600_000;
});

let rpcId = 0;
async function rpc(method, params, auth = AUTH) {
  const response = await fetch(`${base}/mailbux-management/mcp`, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}
const call = async (name, args = {}) => {
  const { body } = await rpc("tools/call", { name: `mailbux_admin_${name}`, arguments: args });
  const text = body.result.content[0].text;
  return { ...body.result, data: body.result.isError ? null : JSON.parse(text), text };
};
const verify = async (auth = AUTH) => {
  const response = await fetch(`${base}/mailbux-management/verify`, {
    method: "POST",
    headers: { authorization: auth },
  });
  return { status: response.status, body: await response.json() };
};
const jmapCalls = () =>
  requests
    .filter((r) => r.url === `${API}/mail`)
    .flatMap((r) => r.body.methodCalls.map(([name]) => name));

test("the credential carries a token of 16 to 512 visible characters", () => {
  assert.equal(parseManagementCredential(AUTH).token, TOKEN);
  assert.equal(parseManagementCredential(credential({ token: "short" })), null);
  assert.equal(parseManagementCredential(credential({ token: "has space inside 1234567" })), null);
  assert.equal(parseManagementCredential("Bearer not-base64-json"), null);
  assert.equal(parseManagementCredential(undefined), null);
});

test("no credential is a 401, and the mailbox endpoint does not accept a management credential", async () => {
  assert.equal((await rpc("ping", {}, "")).status, 401);
  const response = await fetch(`${base}/mailbux/mcp`, {
    method: "POST",
    headers: { authorization: AUTH },
  });
  assert.equal(response.status, 401);
});

test("every tool has the prefix, a typed schema and an effect hint; deletes are flagged", () => {
  assert.ok(MANAGEMENT_TOOLS.length >= 25);
  for (const tool of MANAGEMENT_TOOLS) {
    assert.match(tool.name, /^mailbux_admin_[a-z_]+$/);
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(typeof tool.annotations.readOnlyHint, "boolean");
  }
  assert.deepEqual(
    [...DELETE_TOOL_NAMES].sort(),
    [
      "delete_app_password",
      "delete_dkim",
      "delete_domain",
      "delete_forwarder",
      "delete_mailbox",
      "delete_mailing_list",
    ]
      .map((n) => `mailbux_admin_${n}`)
      .sort(),
  );
  assert.ok(
    MANAGEMENT_TOOLS.every(
      (tool) => tool.name.includes("delete_") === (tool.annotations.destructiveHint === true),
    ),
  );
  // Writes that move mail elsewhere or hand over a mailbox always ask, besides the deletes.
  assert.deepEqual(
    ALWAYS_ASK_TOOL_NAMES.filter((name) => !DELETE_TOOL_NAMES.includes(name)).sort(),
    [
      "attach_mailbox",
      "create_forwarder",
      "create_mailing_list",
      "replace_forwarder",
      "set_mailbox_suspended",
      "update_domain",
      "update_mailbox",
      "update_mailing_list",
    ]
      .map((n) => `mailbux_admin_${n}`)
      .sort(),
  );
  assert.ok(
    !MANAGEMENT_TOOLS.some(
      (tool) => /password/.test(tool.name) && !tool.name.includes("app_password"),
    ),
  );
});

test("tools/list answers over MCP", async () => {
  const { body } = await rpc("tools/list");
  assert.equal(body.result.tools.length, MANAGEMENT_TOOLS.length);
});

test("verify: ok, wrong token, Mailbux plan without API, rate limit, outage; the token is never echoed", async () => {
  assert.deepEqual(await verify(), { status: 200, body: { ok: true } });
  assert.equal(requests[0].url, `${API}/mail/session`);
  const wrong = await verify(credential({ token: "wrong-token-0123456789abcd" }));
  assert.deepEqual(wrong, { status: 401, body: { ok: false, code: "auth" } });
  sessionStatus = 403;
  now += 4 * 3_600_000;
  assert.deepEqual(await verify(), { status: 403, body: { ok: false, code: "mailbux_plan" } });
  sessionStatus = 429;
  now += 4 * 3_600_000;
  assert.equal((await verify()).body.code, "rate_limited");
  sessionStatus = 500;
  now += 4 * 3_600_000;
  assert.equal((await verify()).body.code, "unavailable");
  sessionError = true;
  now += 4 * 3_600_000;
  assert.equal((await verify()).body.code, "unavailable");
  assert.ok(!logs.join("\n").includes(TOKEN));
});

test("verify is limited per token", async () => {
  for (let i = 0; i < LIMITS.verify.max; i++) assert.equal((await verify()).status, 200);
  assert.equal((await verify()).status, 429);
});

test("read tools use the management account and whitelist what they return", async () => {
  const mailboxes = await call("list_mailboxes", { text: "bot", domainId: "d1" });
  const [query, get] = requests.find((r) => r.url === `${API}/mail`).body.methodCalls;
  assert.equal(query[0], "x:Account/query");
  assert.deepEqual(query[1], {
    accountId: "acct-mgmt",
    filter: { text: "bot", domainId: "d1" },
    limit: 50,
  });
  assert.equal(get[0], "x:Account/get");
  assert.deepEqual(Object.keys(mailboxes.data.mailboxes[0]).sort(), [
    "domainId",
    "emailAddress",
    "id",
    "name",
    "quotas",
    "usedDiskQuota",
  ]);
  assert.ok(!mailboxes.text.includes("HASH"));
  const domains = await call("list_domains");
  assert.ok(!domains.text.includes("secretStuff"));
  const passwords = await call("list_app_passwords", { mailboxId: "m9" });
  assert.equal(requests.at(-1).body.methodCalls[0][1].accountId, "m9");
  assert.ok(!passwords.text.includes("LEAK"));
  await call("list_dkim", { domainId: "d1" });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1].filter, { domainId: "d1" });
});

test("write tools send the documented JMAP and REST requests", async () => {
  await call("create_domain", { name: "New.Example.com" });
  const domain = requests.at(-1).body.methodCalls[0];
  assert.equal(domain[0], "x:Domain/set");
  assert.equal(domain[1].create.d.name, "new.example.com");
  assert.equal(domain[1].create.d.dnsManagement["@type"], "Manual");

  await call("create_mailbox", { name: "sales", domainId: "d1", quotaGb: 2 });
  const create = requests.at(-1).body.methodCalls[0][1].create.m;
  assert.equal(create["@type"], "User");
  assert.equal(create.quotas.maxDiskQuota, 2 * 1073741824);
  assert.deepEqual(create.encryptionAtRest, { "@type": "Disabled" });

  await call("update_mailbox", {
    id: "m1",
    quotaGb: 3,
    aliases: [{ name: "info", domainId: "d1" }],
  });
  const update = requests.at(-1).body.methodCalls[0][1].update.m1;
  assert.equal(update["quotas/maxDiskQuota"], 3 * 1073741824);
  assert.deepEqual(update.aliases, { 0: { name: "info", domainId: "d1", enabled: true } });

  await call("update_mailbox", { id: "m1", timeZone: "Europe/London" });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1].update.m1, { timeZone: "Europe/London" });
  await call("set_mailbox_suspended", { id: "m1", suspended: true });
  assert.equal(requests.at(-1).body.methodCalls[0][1].update.m1.permissions["@type"], "Replace");
  await call("set_mailbox_suspended", { id: "m1", suspended: false });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1].update.m1.permissions, {
    "@type": "Inherit",
  });

  await call("update_domain", { id: "d1", catchAllAddress: "all@acme.io" });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1].update.d1, {
    catchAllAddress: "all@acme.io",
  });
  await call("update_domain", { id: "d1", subAddressing: false, allowRelaying: true });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1].update.d1, {
    allowRelaying: true,
    subAddressing: { "@type": "Disabled" },
  });

  // Recipients are a map keyed by address, names are lowercase local parts.
  const list = await call("create_mailing_list", {
    name: "news",
    domainId: "d1",
    recipients: ["a@x.io", "A@x.io", "b@x.io"],
  });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1].create.l.recipients, {
    "a@x.io": true,
    "b@x.io": true,
  });
  assert.equal(list.data.address, "news@acme.io");
  assert.equal(
    (
      await call("create_mailing_list", {
        name: "News List",
        domainId: "d1",
        recipients: ["a@x.io"],
      })
    ).isError,
    true,
  );
  await call("update_mailing_list", { id: "l1", recipients: ["c@x.io"] });
  const listUpdate = requests.at(-1).body.methodCalls[0][1].update.l1;
  assert.deepEqual(listUpdate, { name: "news", domainId: "d1", recipients: { "c@x.io": true } });
  const lists = await call("get_mailing_list", { id: "l1" });
  assert.deepEqual(lists.data.recipients, ["a@x.io", "b@x.io"]);
  assert.ok(!lists.text.includes("secretStuff"));

  // DKIM: a key is generated here, only the public half comes back.
  const dkim = await call("create_dkim", { domainId: "d1", selector: "mbx1" });
  const key = requests.at(-1).body.methodCalls[0][1].create.k;
  assert.equal(key["@type"], "Dkim1RsaSha256");
  assert.match(key.privateKey, /BEGIN PRIVATE KEY/);
  assert.deepEqual(dkim.data, { created: true, id: "k9", selector: "mbx1", publicKey: "PUBKEY" });
  assert.ok(!dkim.text.includes("PRIVATE"));
  await call("set_dkim_stage", { id: "k1", stage: "retiring" });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1].update.k1, { stage: "retiring" });

  await call("create_forwarder", {
    source: "a@acme.io",
    destinations: ["b@acme.io"],
    mode: "copy",
  });
  let rest = requests.at(-1);
  assert.deepEqual([rest.method, rest.url], ["POST", `${API}/forwarders`]);
  await call("replace_forwarder", {
    id: "f1",
    source: "a@acme.io",
    destinations: ["c@acme.io"],
    mode: "forward_only",
  });
  rest = requests.at(-1);
  assert.deepEqual([rest.method, rest.url], ["PUT", `${API}/forwarders/f1`]);
  const created = await call("create_forwarder", {
    source: "a@acme.io",
    destinations: ["z@acme.io"],
    mode: "copy",
  });
  assert.deepEqual(created.data, {
    id: 501,
    domain_id: "dom_1",
    source_address: "a@acme.io",
    destination_addresses: ["z@acme.io"],
    mode: "copy",
    enabled: true,
    status: "sync_pending",
    comment: "",
  });
  const forwarders = (await call("list_forwarders")).data.forwarders;
  assert.equal(forwarders[0].id, 501);
  assert.deepEqual(forwarders[0].destination_addresses, ["b@acme.io"]);
  assert.equal((await call("get_forwarder", { id: "501" })).data.source_address, "a@acme.io");
  // ".." would climb out of /forwarders/.
  for (const bad of ["..", ".", "../x"])
    assert.equal((await call("get_forwarder", { id: bad })).isError, true);
});

test("delete tools destroy by id", async () => {
  await call("delete_mailbox", { id: "m1" });
  assert.deepEqual(requests.at(-1).body.methodCalls[0], [
    "x:Account/set",
    { accountId: "acct-mgmt", destroy: ["m1"] },
    "s",
  ]);
  await call("delete_domain", { id: "d1" });
  assert.equal(requests.at(-1).body.methodCalls[0][0], "x:Domain/set");
  await call("delete_app_password", { mailboxId: "m1", id: "p1" });
  assert.deepEqual(requests.at(-1).body.methodCalls[0][1], { accountId: "m1", destroy: ["p1"] });
  await call("delete_forwarder", { id: "f1" });
  assert.deepEqual(
    [requests.at(-1).method, requests.at(-1).url],
    ["DELETE", `${API}/forwarders/f1`],
  );
  assert.equal((await call("delete_forwarder", { id: ".." })).isError, true);
  await call("delete_mailing_list", { id: "l1" });
  await call("delete_dkim", { id: "k1" });
  assert.equal(requests.at(-1).body.methodCalls[0][0], "x:DkimSignature/set");
});

test("bad arguments are refused before any change is sent", async () => {
  const result = await call("create_mailbox", { name: "bad name", domainId: "d1" });
  assert.equal(result.isError, true);
  assert.equal((await call("update_mailbox", { id: "m1", quotaGb: 0.1 })).isError, true);
  assert.equal((await call("update_mailbox", { id: "m1" })).isError, true);
  assert.equal(jmapCalls().length, 0);
});

test("Mailbux refusals come back in plain words", async () => {
  mailboxStatus = "exists";
  const result = await call("create_mailbox", { name: "dup", domainId: "d1" });
  assert.equal(result.isError, true);
  assert.match(result.text, /already exists/);
  const wrong = await rpc(
    "tools/call",
    { name: "mailbux_admin_list_domains", arguments: {} },
    credential({ token: "wrong-token-0123456789abcd" }),
  );
  assert.match(wrong.body.result.content[0].text, /did not accept the management token/);
  sessionStatus = 403;
  now += 4 * 3_600_000;
  assert.match((await call("list_domains")).text, /paid or lifetime-deal/);
});

test("create_bot_mailbox checks the cap, creates the mailbox and app password, attaches, and hides the secret", async () => {
  const result = await call("create_bot_mailbox", { name: "bot", domainId: "d1" });
  assert.deepEqual(result.data, {
    address: "bot@acme.io",
    attached: true,
    mailboxes_connected: 3,
    mailbox_id: "m1",
  });
  assert.ok(!result.text.includes(APP_SECRET));
  const order = requests
    .map((r) =>
      r.url.startsWith(KRYPTON)
        ? `api:${r.body.phase}`
        : r.body
          ? r.body.methodCalls[0][0]
          : "session",
    )
    .filter((step) => step !== "session");
  assert.deepEqual(order, [
    "api:check",
    "x:Account/set",
    "x:Account/get",
    "x:AppPassword/set",
    "api:attach",
  ]);
  const attach = requests.find((r) => r.body?.phase === "attach");
  assert.deepEqual(attach.body, {
    phase: "attach",
    address: "bot@acme.io",
    appPassword: APP_SECRET,
  });
  assert.equal(attach.url, `${KRYPTON}/api/v1/krypton/mailbux-management/attach`);
  assert.equal(attach.headers.authorization, AUTH);
  assert.ok(!logs.join("\n").includes(APP_SECRET));
});

test("a full workspace stops create_bot_mailbox before anything is created", async () => {
  attachStatuses = [409];
  const result = await call("create_bot_mailbox", { name: "bot", domainId: "d1" });
  assert.equal(result.isError, true);
  assert.match(result.text, /maximum of 10/);
  assert.ok(!jmapCalls().includes("x:Account/set"));
});

test("lists page with position and report where the next page starts", async () => {
  const page = await call("list_mailboxes", { limit: 1, position: 4 });
  assert.equal(requests.find((r) => r.url === `${API}/mail`).body.methodCalls[0][1].position, 4);
  assert.equal(page.data.next_position, 5);
});

test("changes leave one audit line without secrets; reads leave none", async () => {
  await call("list_domains");
  await call("create_domain", { name: "audit.example.com" });
  await call("create_bot_mailbox", { name: "bot", domainId: "d1" });
  const lines = logs.filter((line) => line.includes("audit"));
  assert.equal(lines.length, 2);
  assert.match(
    lines[0],
    /space=sp1 user=u1 tool=mailbux_admin_create_domain target=audit\.example\.com/,
  );
  assert.ok(!logs.join("\n").includes(APP_SECRET) && !logs.join("\n").includes(TOKEN));
});

test("create_bot_mailbox and attach_mailbox are limited per token", async () => {
  for (let i = 0; i < LIMITS.attach.max; i++) await call("attach_mailbox", { mailboxId: "m7" });
  assert.match(
    (await call("attach_mailbox", { mailboxId: "m7" })).text,
    /Too many mailbox connects/,
  );
  assert.match(
    (await call("create_bot_mailbox", { name: "x", domainId: "d1" })).text,
    /Too many mailbox connects/,
  );
});

test("when the attach reply is lost the app password stays: the mailbox may hold it", async () => {
  apiDown = true;
  const lost = await call("attach_mailbox", { mailboxId: "m7" });
  assert.equal(lost.isError, true);
  assert.equal(requests.filter((r) => r.body?.methodCalls?.[0]?.[1]?.destroy).length, 0);
});

test("when attaching fails the mailbox is kept and its new app password is revoked", async () => {
  attachStatuses = [200, 502]; // the cap check passes, the attach fails
  const result = await call("create_bot_mailbox", { name: "bot", domainId: "d1" });
  assert.equal(result.isError, true);
  assert.match(result.text, /bot@acme\.io exists but could not be connected/);
  assert.ok(!result.text.includes(APP_SECRET));
  const revoke = requests
    .filter((r) => r.body?.methodCalls?.[0]?.[0] === "x:AppPassword/set")
    .at(-1).body.methodCalls[0][1];
  assert.deepEqual(revoke, { accountId: "m1", destroy: ["p1"] });
});

test("attach_mailbox connects an existing mailbox without creating one, checking the cap with its address", async () => {
  const result = await call("attach_mailbox", { mailboxId: "m7" });
  assert.equal(result.data.attached, true);
  assert.deepEqual(requests.find((r) => r.body?.phase === "check").body, {
    phase: "check",
    address: "bot@acme.io",
  });
  assert.ok(!jmapCalls().includes("x:Account/set"));
});

test("without a workspace in the credential nothing is attached", async () => {
  const result = await rpc(
    "tools/call",
    { name: "mailbux_admin_attach_mailbox", arguments: { mailboxId: "m7" } },
    `Bearer ${Buffer.from(JSON.stringify({ token: TOKEN })).toString("base64url")}`,
  );
  assert.equal(result.body.result.isError, true);
  assert.ok(!jmapCalls().includes("x:AppPassword/set"));
});

test("management calls are limited per token", async () => {
  for (let i = 0; i < LIMITS.admin.max; i++)
    assert.equal((await call("list_domains")).isError, undefined);
  assert.match((await call("list_domains")).text, /Too many/);
});

test("the schema validator fills the defaults the tools rely on", () => {
  const tool = MANAGEMENT_TOOLS.find((t) => t.name === "mailbux_admin_list_domains");
  assert.equal(validate(tool.inputSchema, {}).limit, 50);
});
