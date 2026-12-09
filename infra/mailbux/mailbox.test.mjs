// Added for the Krypton fork, October 2026: Mailbux on the Mailbux gateway (JMAP).
// Run with: node --test infra/mailbux/
// Mailbux is a fake JMAP server (RFC 8620/8621 shapes): no test reaches Mailbux.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { MAILBUX_HOSTS, MAILBUX_TOOLS, parseMailbuxCredential, SESSION_URL } from "./mailbox.mjs";
import { createMailboxServer } from "./server.mjs";
import { LIMITS, validate } from "./shared.mjs";

const ANNA = { user: "anna@acme.io", pass: "Ab3-secret-Pass" };
const BOB = { user: "bob@acme.io", pass: "Zz9-other-Pass" };
const token = (fields) => Buffer.from(JSON.stringify(fields)).toString("base64url");
const bearer = (accounts) => `Bearer ${token({ accounts })}`;
const AUTH = bearer([ANNA, BOB]);
const API = "https://api.mailbux.com/jmap/";

const MAILBOXES = [
  { id: "mb-in", name: "Inbox", role: "inbox", totalEmails: 2, unreadEmails: 1 },
  { id: "mb-sent", name: "Sent", role: "sent" },
  { id: "mb-drafts", name: "Drafts", role: "drafts" },
  { id: "mb-trash", name: "Trash", role: "trash" },
  { id: "mb-clients", name: "Clients", role: null },
];
const EMAIL = {
  id: "e1",
  threadId: "t1",
  mailboxIds: { "mb-in": true },
  keywords: {},
  from: [{ name: "Carol", email: "carol@client.com" }],
  replyTo: null,
  to: [{ name: null, email: ANNA.user }],
  cc: [],
  subject: "Quote",
  receivedAt: "2026-10-29T10:00:00Z",
  preview: "Can you send…",
  hasAttachment: true,
  messageId: ["<m1@client.com>"],
  references: ["<m0@client.com>"],
  textBody: [{ partId: "1", type: "text/html" }],
  bodyValues: { 1: { value: "<p>Hello <b>Anna</b></p><script>x()</script>" } },
  attachments: [{ name: "brief.pdf", type: "application/pdf", size: 40, blobId: "b1" }],
};

const DRAFT = {
  id: "d1",
  mailboxIds: { "mb-drafts": true },
  keywords: { $draft: true, $seen: true },
  to: [{ name: null, email: "stored@client.com" }],
  cc: [],
  bcc: [{ name: null, email: "hidden@client.com" }],
  subject: "Stored",
};

let requests = [];
let logs = [];
let noSubmission = false;
let noSent = false;
let wrongPassword = null;
let noMail = false;
let apiUrl = API;
let now = Date.UTC(2026, 9, 30);

/** The fake Mailbux: discovery redirect, the session, and the API's method calls. */
async function fakeFetch(url, init) {
  const href = String(url);
  const auth = init.headers.authorization;
  requests.push({
    href,
    auth,
    method: init.method,
    redirect: init.redirect,
    body: init.body ? JSON.parse(init.body) : null,
  });
  const [user, pass] = Buffer.from(auth.replace(/^Basic /, ""), "base64")
    .toString()
    .split(":");
  if (pass !== [ANNA, BOB].find((row) => row.user === user)?.pass || user === wrongPassword)
    return new Response("", { status: 401 });
  if (href === SESSION_URL)
    return new Response(null, { status: 307, headers: { location: "/jmap/session" } });
  if (href === "https://my.mailbux.com/jmap/session")
    return Response.json({
      capabilities: {
        "urn:ietf:params:jmap:core": { maxCallsInRequest: 16 },
        ...(noSubmission ? {} : { "urn:ietf:params:jmap:submission": {} }),
      },
      primaryAccounts: noMail ? {} : { "urn:ietf:params:jmap:mail": `acc-${user}` },
      apiUrl,
    });
  if (href !== API) return new Response("", { status: 404 });
  const { methodCalls } = JSON.parse(init.body);
  const methodResponses = methodCalls.map(([name, args, id]) => {
    assert.equal(args.accountId, `acc-${user}`);
    if (name === "Mailbox/get")
      return [
        name,
        { list: noSent ? MAILBOXES.filter((row) => row.role !== "sent") : MAILBOXES },
        id,
      ];
    if (name === "Email/get" && args.ids?.[0] === "d1") return [name, { list: [DRAFT] }, id];
    if (name === "Email/query") return [name, { ids: ["e1"], total: 1, position: 0 }, id];
    if (name === "Email/get")
      return [name, { list: args.ids?.[0] === "missing" ? [] : [EMAIL] }, id];
    if (name === "Thread/get") return [name, { list: [{ id: "t1", emailIds: ["e1"] }] }, id];
    if (name === "Identity/get")
      return [name, { list: [{ id: "id-anna", email: user, name: "Anna" }] }, id];
    if (name === "Email/set" && args.create)
      return [name, { created: { draft: { id: "e-new", threadId: "t1" } } }, id];
    if (name === "Email/set")
      return [
        name,
        { updated: Object.fromEntries(Object.keys(args.update).map((k) => [k, null])) },
        id,
      ];
    if (name === "EmailSubmission/set") return [name, { created: { send: { id: "sub-1" } } }, id];
    return ["error", { type: "unknownMethod" }, id];
  });
  return Response.json({ methodResponses, sessionState: "s1" });
}

let server;
let base;
before(async () => {
  server = createServer(
    createMailboxServer({ fetchFn: fakeFetch, log: (line) => logs.push(line), now: () => now }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  requests = [];
  logs = [];
  wrongPassword = null;
  noMail = false;
  noSubmission = false;
  noSent = false;
  apiUrl = API;
  now += 4 * 3_600_000; // a fresh rate-limit window and session cache per test
});

let rpcId = 0;
async function rpc(method, params, auth = AUTH) {
  const response = await fetch(`${base}/mailbux/mcp`, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}
async function call(name, args, auth) {
  const { body } = await rpc("tools/call", { name, arguments: args }, auth);
  const text = body.result.content[0].text;
  return { isError: Boolean(body.result.isError), text, json: () => JSON.parse(text) };
}
const verify = (auth) =>
  fetch(`${base}/mailbux/verify`, { method: "POST", headers: { authorization: auth } }).then(
    async (r) => ({
      status: r.status,
      body: await r.json(),
    }),
  );
const apiCalls = () => requests.filter((r) => r.href === API).flatMap((r) => r.body.methodCalls);

test("credentials: only accounts with an address and a password; never a host", () => {
  assert.deepEqual(
    parseMailbuxCredential(bearer([{ ...ANNA, host: "169.254.169.254", apiUrl: "http://evil" }])),
    [ANNA],
  );
  assert.equal(parseMailbuxCredential(bearer([])), null);
  assert.equal(parseMailbuxCredential(bearer([{ user: "nope", pass: ANNA.pass }])), null);
  assert.equal(parseMailbuxCredential(bearer([{ user: ANNA.user, pass: "has space" }])), null);
  assert.equal(parseMailbuxCredential(bearer([ANNA, ANNA])), null);
  assert.equal(
    parseMailbuxCredential(
      bearer(Array.from({ length: 11 }, (_, i) => ({ user: `u${i}@a.io`, pass: ANNA.pass }))),
    ),
    null,
  );
  assert.equal(parseMailbuxCredential("Bearer not-json"), null);
});

test("unauthenticated and non-POST calls are refused", async () => {
  assert.equal((await rpc("tools/list", {}, "Bearer x")).status, 401);
  assert.equal(
    (await fetch(`${base}/mailbux/mcp`, { headers: { authorization: AUTH } })).status,
    405,
  );
  assert.equal(
    (await fetch(`${base}/mailbux/other`, { method: "POST", headers: { authorization: AUTH } }))
      .status,
    404,
  );
});

test("discovery follows the redirect to the session and sends Basic auth only to Mailbux hosts", async () => {
  const { json } = await call("mailbux_list_mailboxes", {});
  assert.equal(json().mailboxes[0].role, "inbox");
  assert.deepEqual(
    requests.map((r) => r.href),
    [SESSION_URL, "https://my.mailbux.com/jmap/session", API],
  );
  for (const r of requests) {
    assert.ok(MAILBUX_HOSTS.has(new URL(r.href).hostname));
    assert.equal(r.redirect, "manual");
    assert.equal(r.auth, `Basic ${Buffer.from(`${ANNA.user}:${ANNA.pass}`).toString("base64")}`);
  }
});

test("a session pointing the API at another host is refused before the password goes there", async () => {
  apiUrl = "https://evil.example/jmap/";
  const { isError, text } = await call("mailbux_list_mailboxes", {});
  assert.ok(isError);
  assert.match(text, /does not use/);
  assert.ok(requests.every((r) => MAILBUX_HOSTS.has(new URL(r.href).hostname)));
});

test("verify: ok, wrong password, no mailbox, and one account only", async () => {
  assert.deepEqual(await verify(bearer([ANNA])), { status: 200, body: { ok: true } });
  wrongPassword = ANNA.user;
  assert.deepEqual(await verify(bearer([ANNA])), {
    status: 401,
    body: { ok: false, code: "auth" },
  });
  wrongPassword = null;
  noMail = true;
  assert.deepEqual((await verify(bearer([BOB]))).body, { ok: false, code: "no_mail" });
  assert.equal((await verify(bearer([ANNA, BOB]))).status, 400);
});

test("verify is rate limited per mailbox", async () => {
  for (let i = 0; i < LIMITS.verify.max; i++)
    assert.equal((await verify(bearer([ANNA]))).status, 200);
  assert.deepEqual((await verify(bearer([ANNA]))).body, { ok: false, code: "rate_limited" });
});

test("tools/list names every tool, and every schema is strict", async () => {
  const { body } = await rpc("tools/list", {});
  assert.deepEqual(
    body.result.tools.map((tool) => tool.name),
    MAILBUX_TOOLS.map((tool) => tool.name),
  );
  for (const tool of MAILBUX_TOOLS)
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
  assert.throws(() =>
    validate(MAILBUX_TOOLS.find((t) => t.name === "mailbux_send").inputSchema, {
      to: ["a@b.co\r\nBcc: x@y.z"],
    }),
  );
  assert.throws(() =>
    validate(MAILBUX_TOOLS.find((t) => t.name === "mailbux_move").inputSchema, {
      ids: ["../x"],
      to: "inbox",
    }),
  );
});

test("list_accounts shows addresses only; account picks the mailbox", async () => {
  const { text } = await call("mailbux_list_accounts", {});
  assert.deepEqual(JSON.parse(text), { accounts: [ANNA.user, BOB.user] });
  assert.doesNotMatch(text, /secret|Pass/);
  await call("mailbux_list_mailboxes", { account: BOB.user });
  assert.ok(
    requests.every((r) =>
      r.auth.includes(Buffer.from(`${BOB.user}:${BOB.pass}`).toString("base64")),
    ),
  );
  const missing = await call("mailbux_list_mailboxes", { account: "carol@acme.io" });
  assert.ok(missing.isError);
});

test("search builds an RFC 8621 filter with a back-reference, newest first", async () => {
  const { json } = await call("mailbux_search", {
    from: "carol",
    mailbox: "Inbox",
    unread: true,
    after: "2026-10-01",
  });
  assert.equal(json().emails[0].subject, "Quote");
  assert.deepEqual(json().emails[0].mailboxes, ["Inbox"]);
  const [query, get] = apiCalls().slice(-2);
  assert.equal(query[0], "Email/query");
  assert.deepEqual(query[1].filter, {
    from: "carol",
    inMailbox: "mb-in",
    after: "2026-10-01T00:00:00Z",
    notKeyword: "$seen",
  });
  assert.deepEqual(query[1].sort, [{ property: "receivedAt", isAscending: false }]);
  assert.deepEqual(get[1]["#ids"], { resultOf: "q", name: "Email/query", path: "/ids" });
  const bad = await call("mailbux_list_recent", { mailbox: "Nowhere" });
  assert.match(bad.text, /mailbux_list_mailboxes/);
});

test("read_email returns plain text without scripts and attachment names", async () => {
  const { json } = await call("mailbux_read_email", { id: "e1" });
  assert.equal(json().text, "Hello Anna");
  assert.deepEqual(json().attachments, [{ name: "brief.pdf", type: "application/pdf", size: 40 }]);
  assert.ok((await call("mailbux_read_email", { id: "missing" })).isError);
  const thread = await call("mailbux_read_thread", { thread_id: "t1" });
  assert.equal(thread.json().emails.length, 1);
});

test("mark, move, label and trash patch keywords and mailboxes; nothing is destroyed", async () => {
  await call("mailbux_mark", { ids: ["e1"], read: true, flagged: false });
  await call("mailbux_move", { ids: ["e1"], to: "clients" });
  await call("mailbux_label", {
    ids: ["e1"],
    add_mailboxes: ["Clients"],
    add_keywords: ["follow/up"],
  });
  await call("mailbux_trash", { ids: ["e1"] });
  const updates = apiCalls()
    .filter(([name]) => name === "Email/set")
    .map(([, args]) => args.update.e1);
  assert.deepEqual(updates, [
    { "keywords/$seen": true, "keywords/$flagged": null },
    { mailboxIds: { "mb-clients": true } },
    { "mailboxIds/mb-clients": true, "keywords/follow~1up": true },
    { mailboxIds: { "mb-trash": true } },
  ]);
  assert.ok(apiCalls().every(([, args]) => !args.destroy));
});

test("a draft answering an email threads it and goes to Drafts", async () => {
  const { json } = await call("mailbux_create_draft", { reply_to: "e1", text: "Sure." });
  assert.equal(json().draft_id, "e-new");
  const create = apiCalls().find(([name, args]) => name === "Email/set" && args.create)[1].create
    .draft;
  assert.deepEqual(create.mailboxIds, { "mb-drafts": true });
  assert.deepEqual(create.inReplyTo, ["<m1@client.com>"]);
  assert.deepEqual(create.references, ["<m0@client.com>", "<m1@client.com>"]);
  assert.equal(create.subject, "Re: Quote");
  assert.deepEqual(create.to, [{ name: "Carol", email: "carol@client.com" }]);
  assert.deepEqual(create.from, [{ name: "Anna", email: ANNA.user }]);
  assert.equal(logs.length, 0);
});

test("send submits through EmailSubmission, files it in Sent and writes one audit line", async () => {
  const { json } = await call("mailbux_send", {
    to: ["Carol <carol@client.com>"],
    bcc: ["boss@acme.io"],
    subject: "Quote",
    text: "Attached.",
  });
  assert.deepEqual(json(), { sent: true, submission_id: "sub-1", email_id: "e-new" });
  const submission = apiCalls().find(([name]) => name === "EmailSubmission/set")[1];
  assert.deepEqual(submission.create.send, { identityId: "id-anna", emailId: "#draft" });
  assert.deepEqual(submission.onSuccessUpdateEmail["#send"], {
    "keywords/$draft": null,
    "mailboxIds/mb-drafts": null,
    "mailboxIds/mb-sent": true,
  });
  assert.equal(logs.length, 1);
  const line = JSON.parse(logs[0]);
  assert.equal(line.audit, "krypton-mailbux.send");
  assert.equal(line.ok, true);
  assert.deepEqual(line.to, ["Carol <carol@client.com>"]);
  assert.equal(line.bcc_count, 1);
  assert.doesNotMatch(logs[0], /Attached|Quote|boss@acme|secret/);
  assert.ok((await call("mailbux_send", { text: "nobody" })).isError);
});

test("send with draft_id shows and audits the draft's own recipients; other ids are refused", async () => {
  const sent = await call("mailbux_send", { draft_id: "d1" });
  assert.equal(sent.isError, false, sent.text);
  const submission = apiCalls().find(([name]) => name === "EmailSubmission/set")[1];
  assert.deepEqual(submission.create.send, { identityId: "id-anna", emailId: "d1" });
  const line = JSON.parse(logs.at(-1));
  assert.deepEqual(line.to, ["stored@client.com"]);
  assert.equal(line.bcc_count, 1);
  // Recipients next to the id would not be the ones the server sends to.
  const mixed = await call("mailbux_send", { draft_id: "d1", to: ["boss@acme.com"] });
  assert.ok(mixed.isError);
  assert.match(mixed.text, /leave out to/);
  // e1 is an inbox email, not a draft; "missing" does not exist.
  assert.match((await call("mailbux_send", { draft_id: "e1" })).text, /not a draft/);
  assert.match((await call("mailbux_send", { draft_id: "missing" })).text, /no draft/);
  assert.equal(apiCalls().filter(([name]) => name === "EmailSubmission/set").length, 1);
});

test("without a Sent mailbox the sent email stays in Drafts, only $draft is cleared", async () => {
  noSent = true;
  assert.equal((await call("mailbux_send", { to: ["c@d.io"], text: "x" })).isError, false);
  const submission = apiCalls().find(([name]) => name === "EmailSubmission/set")[1];
  assert.deepEqual(submission.onSuccessUpdateEmail["#send"], { "keywords/$draft": null });
});

test("a mailbox without submission saves drafts but says clearly it cannot send", async () => {
  noSubmission = true;
  const draft = await call("mailbux_create_draft", { to: ["c@d.io"], text: "x" });
  assert.equal(draft.isError, false, draft.text);
  assert.equal(
    apiCalls().some(([name]) => name === "Identity/get"),
    false,
  );
  const create = apiCalls().find(([name, args]) => name === "Email/set" && args.create)[1].create
    .draft;
  assert.deepEqual(create.from, [{ name: null, email: ANNA.user }]);
  const send = await call("mailbux_send", { to: ["c@d.io"], text: "x" });
  assert.ok(send.isError);
  assert.match(send.text, /cannot send email/);
});

test("sends are limited per mailbox per hour", async () => {
  for (let i = 0; i < LIMITS.sends.max; i++)
    assert.equal((await call("mailbux_send", { to: ["c@d.io"], text: "x" })).isError, false);
  const { isError, text } = await call("mailbux_send", { to: ["c@d.io"], text: "x" });
  assert.ok(isError);
  assert.match(text, /Send limit/);
});

test("a revoked app password says reconnect, and the password is never in a result or log", async () => {
  wrongPassword = ANNA.user;
  const { isError, text } = await call("mailbux_list_recent", {});
  assert.ok(isError);
  assert.match(text, /Reconnect Mailbux/);
  assert.ok(!logs.join("\n").includes(ANNA.pass));
});
