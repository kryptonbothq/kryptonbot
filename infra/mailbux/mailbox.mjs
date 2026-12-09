// Added for the Krypton fork, October 2026: Mailbux on the Mailbux gateway, over JMAP
// (RFC 8620 core, RFC 8621 mail) with a Mailbux app password and HTTP Basic auth, so bots get real
// business mailboxes. Served by server.mjs at /mailbux/mcp and /mailbux/verify. Each workspace's MCP row carries its own
// mailboxes (address + app password each, stored encrypted by Krypton) as the Bearer token; the
// gateway holds no credential of its own. Hosts are pinned: discovery at my.mailbux.com, the API
// wherever the session says, but only on a Mailbux host over https. Passwords are never logged.
// Every send writes one audit line. Mail is never destroyed: trash moves it to the Trash mailbox.
import { createHash } from "node:crypto";
import { HttpError, PROTOCOL_VERSIONS, readBody, send } from "../memory/gate/gate.mjs";
import { ToolError, toolJson, toolText, validate } from "./shared.mjs";

/** RFC 8620 §2.2 discovery; it redirects to the session resource. */
export const SESSION_URL = "https://my.mailbux.com/.well-known/jmap";
/** The only hosts a Mailbux credential is ever sent to. */
export const MAILBUX_HOSTS = new Set(["my.mailbux.com", "api.mailbux.com"]);
export const MAX_ACCOUNTS = 10;

const CORE = "urn:ietf:params:jmap:core";
const MAIL = "urn:ietf:params:jmap:mail";
const SUBMISSION = "urn:ietf:params:jmap:submission";
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_TOKEN_CHARS = 16_384;
const MAX_RESPONSE_CHARS = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;
const SESSION_TTL_MS = 5 * 60_000;
const TEXT_CHARS = 20_000;
const MAX_TEXT_CHARS = 100_000;
const MAX_RECIPIENTS = 50;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const PASSWORD = /^[\x21-\x7e]{8,256}$/;
const INSTRUCTIONS =
  "Mailbux mailboxes connected to this workspace, over JMAP. Start with mailbux_list_accounts when " +
  "more than one mailbox is connected, then mailbux_list_recent or mailbux_search. Ids are JMAP ids. " +
  "Confirm recipients and content with the user before mailbux_send; prefer mailbux_create_draft " +
  "when unsure. Mail is never destroyed: mailbux_trash moves it to Trash.";

/** Bearer token -> [{ user, pass }], or null. Only these fields are read; never a host. */
export function parseMailbuxCredential(header) {
  const token = /^Bearer (\S+)$/.exec(header ?? "")?.[1] ?? "";
  if (!token || token.length > MAX_TOKEN_CHARS) return null;
  try {
    const value = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    const list = Array.isArray(value?.accounts) ? value.accounts : null;
    if (!list || list.length < 1 || list.length > MAX_ACCOUNTS) return null;
    const accounts = list.map((row) => ({
      user: typeof row?.user === "string" ? row.user.trim().toLowerCase() : "",
      pass: typeof row?.pass === "string" ? row.pass : "",
    }));
    if (!accounts.every(({ user, pass }) => EMAIL.test(user) && PASSWORD.test(pass))) return null;
    return new Set(accounts.map((row) => row.user)).size === accounts.length ? accounts : null;
  } catch {
    return null;
  }
}

const keyOf = ({ user, pass }) =>
  createHash("sha256").update(`mailbux\n${user}\n${pass}`).digest("hex");

/** An https URL on a Mailbux host, or a ToolError: nothing else ever gets the password. */
function pinned(raw, base) {
  let url;
  try {
    url = new URL(raw, base);
  } catch {
    throw new ToolError("Mailbux sent an address Krypton does not use.");
  }
  if (url.protocol !== "https:" || !MAILBUX_HOSTS.has(url.hostname) || url.port || url.username)
    throw new ToolError("Mailbux sent an address Krypton does not use.");
  return url;
}

class AuthError extends ToolError {}

/** A JMAP client for one mailbox. `fetchFn` is the only network access. */
export function createJmapClient(
  account,
  { fetchFn = fetch, now = Date.now, sessions = new Map() } = {},
) {
  const authorization = `Basic ${Buffer.from(`${account.user}:${account.pass}`).toString("base64")}`;
  const key = keyOf(account);

  async function request(url, init) {
    const response = await fetchFn(url, {
      ...init,
      headers: { authorization, accept: "application/json", ...(init?.headers ?? {}) },
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      sessions.delete(key);
      throw new AuthError("Mailbux refused the app password. Reconnect Mailbux in Integrations.");
    }
    return response;
  }

  async function json(response) {
    const text = await response.text();
    if (text.length > MAX_RESPONSE_CHARS)
      throw new ToolError("Mailbux answered with too much data.");
    try {
      return JSON.parse(text);
    } catch {
      throw new ToolError("Mailbux answered with something Krypton cannot read.");
    }
  }

  /** RFC 8620 §2: the session, following at most three redirects, each pinned. */
  async function session() {
    const held = sessions.get(key);
    if (held && now() - held.at < SESSION_TTL_MS) return held.value;
    let url = pinned(SESSION_URL);
    for (let hop = 0; ; hop++) {
      const response = await request(url, { method: "GET" });
      if (response.status >= 300 && response.status < 400) {
        if (hop >= 3) throw new ToolError("Mailbux redirected too many times.");
        url = pinned(response.headers.get("location") ?? "", url);
        continue;
      }
      if (!response.ok)
        throw new ToolError(`Mailbux is unavailable right now (HTTP ${response.status}).`);
      const body = await json(response);
      const accountId = body?.primaryAccounts?.[MAIL];
      if (typeof accountId !== "string" || !accountId)
        throw new ToolError("This Mailbux login has no mailbox.", { cause: "no_mail" });
      const value = {
        apiUrl: pinned(body.apiUrl).href,
        accountId,
        submission: Boolean(body.capabilities?.[SUBMISSION]),
        maxCalls: Number(body.capabilities?.[CORE]?.maxCallsInRequest) || 16,
      };
      sessions.set(key, { at: now(), value });
      if (sessions.size > 1000) sessions.delete(sessions.keys().next().value);
      return value;
    }
  }

  /** RFC 8620 §3: one request; any method error becomes a ToolError the bot can act on. */
  async function call(methodCalls, using = [CORE, MAIL]) {
    const { apiUrl, accountId } = await session();
    const calls = methodCalls.map(([name, args, id]) => [name, { accountId, ...args }, id]);
    const response = await request(apiUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ using, methodCalls: calls }),
    });
    if (!response.ok) {
      const problem = await json(response).catch(() => null);
      throw new ToolError(
        `Mailbux refused this: ${String(problem?.detail ?? problem?.type ?? `HTTP ${response.status}`).slice(0, 300)}`,
      );
    }
    const body = await json(response);
    const results = Array.isArray(body?.methodResponses) ? body.methodResponses : [];
    for (const [name, args] of results)
      if (name === "error")
        throw new ToolError(
          `Mailbux refused this: ${String(args?.type ?? "error")}${args?.description ? ` (${String(args.description).slice(0, 300)})` : ""}`,
        );
    return Object.fromEntries(results.map(([, args, id]) => [id, args]));
  }

  return { session, call, account: account.user };
}

// ---------------------------------------------------------------------------------------------
// Tools

const id = { type: "string", minLength: 1, maxLength: 255, pattern: "^[A-Za-z0-9_-]+$" };
const ids = { type: "array", items: id, minItems: 1, maxItems: 100, description: "Email ids." };
const accountField = {
  type: "string",
  maxLength: 254,
  pattern: "^[^\\s@]+@[^\\s@]+$",
  description:
    "Which connected mailbox (its address, from mailbux_list_accounts). Default: the first.",
};
const mailboxRef = (description) => ({
  type: "string",
  minLength: 1,
  maxLength: 255,
  pattern: "^[^\\r\\n\\x00]+$",
  description,
});
const MAILBOX_HINT =
  "A mailbox id, a role (inbox, sent, drafts, trash, archive, junk) or a mailbox name from mailbux_list_mailboxes.";
const limit = { type: "integer", minimum: 1, maximum: 50, default: 20 };
// A bare address or "Name <address>"; no line breaks, so nothing can be added to the headers.
const address = {
  type: "string",
  maxLength: 320,
  pattern:
    "^(?:[^\\r\\n<>]{0,200}<[^\\s@<>]+@[^\\s@<>]+\\.[^\\s@<>]+>|[^\\s@<>]+@[^\\s@<>]+\\.[^\\s@<>]+)$",
};
const addresses = { type: "array", items: address, maxItems: MAX_RECIPIENTS };
const keyword = { type: "string", minLength: 1, maxLength: 255, pattern: "^[\\x21-\\x7e]+$" };
const compose = {
  type: "object",
  additionalProperties: false,
  properties: {
    account: accountField,
    to: addresses,
    cc: addresses,
    bcc: addresses,
    subject: { type: "string", maxLength: 998, pattern: "^[^\\r\\n]*$" },
    text: { type: "string", maxLength: 500_000, description: "Plain text body." },
    html: { type: "string", maxLength: 1_000_000, description: "Optional HTML body." },
    reply_to: {
      ...id,
      description:
        "Id of the email this answers. Sets In-Reply-To and References so it threads; `to` and " +
        "`subject` default to the sender and Re: subject.",
    },
  },
};

/** "Name <a@b.c>" or "a@b.c" -> a JMAP EmailAddress. */
function parseAddress(value) {
  const match = /^(.*)<([^<>]+)>$/.exec(value.trim());
  if (!match) return { name: null, email: value.trim() };
  const name = match[1].trim().replace(/^"(.*)"$/, "$1");
  return { name: name || null, email: match[2].trim() };
}
const shown = (list) =>
  Array.isArray(list)
    ? list.map((row) => (row?.name ? `${row.name} <${row.email}>` : (row?.email ?? "")))
    : [];

const SUMMARY = [
  "id",
  "threadId",
  "mailboxIds",
  "keywords",
  "from",
  "to",
  "cc",
  "subject",
  "receivedAt",
  "size",
  "preview",
  "hasAttachment",
];

function summary(email, names) {
  const keywords = Object.keys(email.keywords ?? {});
  return {
    id: email.id,
    thread_id: email.threadId ?? null,
    date: email.receivedAt ?? null,
    from: shown(email.from),
    to: shown(email.to),
    cc: shown(email.cc),
    subject: email.subject ?? "",
    preview: email.preview ?? "",
    unread: !keywords.includes("$seen"),
    flagged: keywords.includes("$flagged"),
    keywords,
    mailboxes: Object.keys(email.mailboxIds ?? {}).map((box) => names.get(box) ?? box),
    has_attachment: Boolean(email.hasAttachment),
    size: email.size ?? null,
  };
}

async function mailboxes(client) {
  const { m } = await client.call([
    [
      "Mailbox/get",
      { properties: ["id", "name", "role", "parentId", "totalEmails", "unreadEmails"] },
      "m",
    ],
  ]);
  return Array.isArray(m?.list) ? m.list : [];
}

/** A mailbox id from an id, a role or a name; a ToolError naming the fix otherwise. */
function resolveMailbox(list, ref) {
  const wanted = ref.trim().toLowerCase();
  const found =
    list.find((box) => box.id === ref) ??
    list.find((box) => (box.role ?? "").toLowerCase() === wanted) ??
    list.find((box) => (box.name ?? "").toLowerCase() === wanted);
  if (!found) throw new ToolError(`There is no mailbox "${ref}". Use mailbux_list_mailboxes.`);
  return found.id;
}
const roleOf = (list, role) => list.find((box) => box.role === role)?.id ?? null;
const namesOf = (list) => new Map(list.map((box) => [box.id, box.name ?? box.role ?? box.id]));

async function queryEmails(client, filter, { limit: count, position = 0 }) {
  const list = await mailboxes(client);
  const resolved = { ...filter };
  if (resolved.inMailbox) resolved.inMailbox = resolveMailbox(list, resolved.inMailbox);
  const result = await client.call([
    [
      "Email/query",
      {
        filter: resolved,
        sort: [{ property: "receivedAt", isAscending: false }],
        position,
        limit: count,
        calculateTotal: true,
      },
      "q",
    ],
    [
      "Email/get",
      { "#ids": { resultOf: "q", name: "Email/query", path: "/ids" }, properties: SUMMARY },
      "g",
    ],
  ]);
  const names = namesOf(list);
  return {
    total: result.q?.total ?? null,
    position: result.q?.position ?? position,
    emails: (result.g?.list ?? []).map((email) => summary(email, names)),
  };
}

/** Plain text from a body part: HTML loses its tags. ponytail: no HTML parser; enough for a bot. */
const plain = (value, type) =>
  type === "text/html"
    ? value
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
        .replace(/<br\s*\/?>|<\/p>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    : value;

function bodyText(email, maxChars) {
  const parts = Array.isArray(email.textBody) ? email.textBody : [];
  const text = parts
    .map((part) => plain(email.bodyValues?.[part.partId]?.value ?? "", part.type))
    .join("\n\n");
  return text.length > maxChars
    ? { text: text.slice(0, maxChars), truncated: true }
    : { text, truncated: false };
}

async function identityFor(client) {
  const { i } = await client.call([["Identity/get", {}, "i"]], [CORE, MAIL, SUBMISSION]);
  const list = Array.isArray(i?.list) ? i.list : [];
  const own = list.find((row) => (row.email ?? "").toLowerCase() === client.account) ?? list[0];
  if (!own?.id)
    throw new ToolError("This Mailbux mailbox has no sending identity. Set one up in Mailbux.");
  return own;
}

/** The new email's properties for Email/set create (RFC 8621 §4.6), reply headers included. */
async function draftOf(client, args, list, from) {
  let { to = [], subject } = args;
  let headers = {};
  if (args.reply_to) {
    const { g } = await client.call([
      [
        "Email/get",
        {
          ids: [args.reply_to],
          properties: ["messageId", "references", "subject", "from", "replyTo"],
        },
        "g",
      ],
    ]);
    const original = g?.list?.[0];
    if (!original) throw new ToolError(`There is no email "${args.reply_to}".`);
    const parent = original.messageId?.[0];
    if (parent)
      headers = {
        inReplyTo: [parent],
        references: [...(original.references ?? []), parent].slice(-100),
      };
    if (!to.length) to = shown(original.replyTo?.length ? original.replyTo : original.from);
    if (subject === undefined)
      subject = /^re:/i.test(original.subject ?? "")
        ? original.subject
        : `Re: ${original.subject ?? ""}`;
  }
  const drafts = roleOf(list, "drafts");
  if (!drafts) throw new ToolError("This mailbox has no Drafts mailbox.");
  const bodyValues = {};
  const email = {
    mailboxIds: { [drafts]: true },
    keywords: { $draft: true, $seen: true },
    from: [{ name: from.name || null, email: from.email }],
    to: to.map(parseAddress),
    cc: (args.cc ?? []).map(parseAddress),
    bcc: (args.bcc ?? []).map(parseAddress),
    subject: subject ?? "",
    ...headers,
  };
  if (args.text !== undefined || args.html === undefined) {
    bodyValues.t = { value: args.text ?? "" };
    email.textBody = [{ partId: "t", type: "text/plain" }];
  }
  if (args.html !== undefined) {
    bodyValues.h = { value: args.html };
    email.htmlBody = [{ partId: "h", type: "text/html" }];
  }
  return { ...email, bodyValues };
}

/** Updates `ids` with one patch each; reports which ids Mailbux refused. */
async function patchEmails(client, emailIds, patch) {
  const { u } = await client.call([
    ["Email/set", { update: Object.fromEntries(emailIds.map((emailId) => [emailId, patch])) }, "u"],
  ]);
  const failed = Object.entries(u?.notUpdated ?? {}).map(([emailId, err]) => ({
    id: emailId,
    error: err?.type ?? "error",
  }));
  return { updated: Object.keys(u?.updated ?? {}), failed };
}

/** Compose fields a saved draft already holds; mailbux_send with `draft_id` takes none of them. */
const DRAFT_FIELDS = ["to", "cc", "bcc", "subject", "text", "html", "reply_to"];

export const MAILBUX_TOOLS = [
  {
    name: "mailbux_list_accounts",
    description: "List the Mailbux mailboxes connected to this workspace (addresses only).",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true },
    local: true,
    run: (_args, ctx) => ({ accounts: ctx.accounts }),
  },
  {
    name: "mailbux_list_mailboxes",
    description:
      "List the mailbox's folders (Inbox, Sent, Drafts, Trash and your own) with their role and unread count.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { account: accountField },
    },
    annotations: { readOnlyHint: true },
    run: async (_args, ctx) => ({
      mailboxes: (await mailboxes(ctx.client)).map((box) => ({
        id: box.id,
        name: box.name,
        role: box.role ?? null,
        parent_id: box.parentId ?? null,
        total: box.totalEmails ?? null,
        unread: box.unreadEmails ?? null,
      })),
    }),
  },
  {
    name: "mailbux_search",
    description:
      "Search email, newest first. Combine `text` (anywhere), `from`, `to`, `subject`, `mailbox`, `after`/`before` (ISO dates), `unread` and `has_attachment`.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        account: accountField,
        text: { type: "string", maxLength: 500 },
        from: { type: "string", maxLength: 320 },
        to: { type: "string", maxLength: 320 },
        subject: { type: "string", maxLength: 500 },
        mailbox: mailboxRef(MAILBOX_HINT),
        after: { type: "string", maxLength: 40, pattern: "^\\d{4}-\\d{2}-\\d{2}(T[\\d:.]+Z)?$" },
        before: { type: "string", maxLength: 40, pattern: "^\\d{4}-\\d{2}-\\d{2}(T[\\d:.]+Z)?$" },
        unread: { type: "boolean" },
        has_attachment: { type: "boolean" },
        limit,
        position: { type: "integer", minimum: 0, maximum: 100_000, default: 0 },
      },
    },
    annotations: { readOnlyHint: true },
    run: (args, ctx) => {
      const date = (value) => (value.includes("T") ? value : `${value}T00:00:00Z`);
      const filter = {
        ...(args.text ? { text: args.text } : {}),
        ...(args.from ? { from: args.from } : {}),
        ...(args.to ? { to: args.to } : {}),
        ...(args.subject ? { subject: args.subject } : {}),
        ...(args.mailbox ? { inMailbox: args.mailbox } : {}),
        ...(args.after ? { after: date(args.after) } : {}),
        ...(args.before ? { before: date(args.before) } : {}),
        ...(args.unread === true
          ? { notKeyword: "$seen" }
          : args.unread === false
            ? { hasKeyword: "$seen" }
            : {}),
        ...(args.has_attachment !== undefined ? { hasAttachment: args.has_attachment } : {}),
      };
      return queryEmails(ctx.client, filter, args);
    },
  },
  {
    name: "mailbux_list_recent",
    description: "The newest emails in one mailbox (default Inbox).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        account: accountField,
        mailbox: { ...mailboxRef(MAILBOX_HINT), default: "inbox" },
        limit,
      },
    },
    annotations: { readOnlyHint: true },
    run: (args, ctx) => queryEmails(ctx.client, { inMailbox: args.mailbox }, args),
  },
  {
    name: "mailbux_read_email",
    description:
      "Read one email: headers, plain text body and attachment names. Reading does not mark it read.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        account: accountField,
        id,
        max_chars: { type: "integer", minimum: 100, maximum: MAX_TEXT_CHARS, default: TEXT_CHARS },
      },
    },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const list = await mailboxes(ctx.client);
      const { g } = await ctx.client.call([
        [
          "Email/get",
          {
            ids: [args.id],
            properties: [
              ...SUMMARY,
              "replyTo",
              "bcc",
              "messageId",
              "inReplyTo",
              "references",
              "textBody",
              "bodyValues",
              "attachments",
            ],
            fetchTextBodyValues: true,
            maxBodyValueBytes: args.max_chars * 4,
          },
          "g",
        ],
      ]);
      const email = g?.list?.[0];
      if (!email) throw new ToolError(`There is no email "${args.id}".`);
      return {
        ...summary(email, namesOf(list)),
        reply_to: shown(email.replyTo),
        message_id: email.messageId?.[0] ?? null,
        in_reply_to: email.inReplyTo ?? [],
        ...bodyText(email, args.max_chars),
        attachments: (email.attachments ?? []).map((part) => ({
          name: part.name ?? null,
          type: part.type ?? null,
          size: part.size ?? null,
        })),
      };
    },
  },
  {
    name: "mailbux_read_thread",
    description:
      "Every email in a conversation, oldest first, as summaries. Read one with mailbux_read_email.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["thread_id"],
      properties: { account: accountField, thread_id: id },
    },
    annotations: { readOnlyHint: true },
    run: async (args, ctx) => {
      const list = await mailboxes(ctx.client);
      const result = await ctx.client.call([
        ["Thread/get", { ids: [args.thread_id] }, "t"],
        [
          "Email/get",
          {
            "#ids": { resultOf: "t", name: "Thread/get", path: "/list/*/emailIds" },
            properties: SUMMARY,
          },
          "g",
        ],
      ]);
      if (!result.t?.list?.length) throw new ToolError(`There is no thread "${args.thread_id}".`);
      const names = namesOf(list);
      const emails = (result.g?.list ?? []).map((email) => summary(email, names));
      return {
        thread_id: args.thread_id,
        emails: emails.sort((a, b) => String(a.date).localeCompare(String(b.date))),
      };
    },
  },
  {
    name: "mailbux_mark",
    description: "Mark emails read or unread, and flagged or not.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["ids"],
      properties: {
        account: accountField,
        ids,
        read: { type: "boolean" },
        flagged: { type: "boolean" },
      },
    },
    run: (args, ctx) => {
      const patch = {
        ...(args.read !== undefined ? { "keywords/$seen": args.read ? true : null } : {}),
        ...(args.flagged !== undefined ? { "keywords/$flagged": args.flagged ? true : null } : {}),
      };
      if (!Object.keys(patch).length) throw new ToolError("Set `read`, `flagged` or both.");
      return patchEmails(ctx.client, args.ids, patch);
    },
  },
  {
    name: "mailbux_move",
    description: "Move emails into one mailbox (they leave every other mailbox).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["ids", "to"],
      properties: { account: accountField, ids, to: mailboxRef(MAILBOX_HINT) },
    },
    run: async (args, ctx) => {
      const target = resolveMailbox(await mailboxes(ctx.client), args.to);
      return patchEmails(ctx.client, args.ids, { mailboxIds: { [target]: true } });
    },
  },
  {
    name: "mailbux_label",
    description:
      "Add or remove labels: `add_mailboxes`/`remove_mailboxes` file an email in more than one mailbox; `add_keywords`/`remove_keywords` set custom keywords (tags).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["ids"],
      properties: {
        account: accountField,
        ids,
        add_mailboxes: { type: "array", items: mailboxRef(MAILBOX_HINT), maxItems: 20 },
        remove_mailboxes: { type: "array", items: mailboxRef(MAILBOX_HINT), maxItems: 20 },
        add_keywords: { type: "array", items: keyword, maxItems: 20 },
        remove_keywords: { type: "array", items: keyword, maxItems: 20 },
      },
    },
    run: async (args, ctx) => {
      const list = await mailboxes(ctx.client);
      const patch = {};
      for (const ref of args.add_mailboxes ?? [])
        patch[`mailboxIds/${resolveMailbox(list, ref)}`] = true;
      for (const ref of args.remove_mailboxes ?? [])
        patch[`mailboxIds/${resolveMailbox(list, ref)}`] = null;
      for (const word of args.add_keywords ?? [])
        patch[`keywords/${word.replace(/[~/]/g, (c) => (c === "~" ? "~0" : "~1"))}`] = true;
      for (const word of args.remove_keywords ?? [])
        patch[`keywords/${word.replace(/[~/]/g, (c) => (c === "~" ? "~0" : "~1"))}`] = null;
      if (!Object.keys(patch).length)
        throw new ToolError("Name at least one mailbox or keyword to add or remove.");
      return patchEmails(ctx.client, args.ids, patch);
    },
  },
  {
    name: "mailbux_trash",
    description:
      "Move emails to Trash. Nothing is destroyed; Mailbux empties Trash on its own schedule.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["ids"],
      properties: { account: accountField, ids },
    },
    run: async (args, ctx) => {
      const trash = roleOf(await mailboxes(ctx.client), "trash");
      if (!trash) throw new ToolError("This mailbox has no Trash mailbox.");
      return patchEmails(ctx.client, args.ids, { mailboxIds: { [trash]: true } });
    },
  },
  {
    name: "mailbux_create_draft",
    description:
      "Save a draft in Drafts (nothing is sent). Use reply_to to answer an email in its thread.",
    inputSchema: compose,
    run: async (args, ctx) => {
      const list = await mailboxes(ctx.client);
      // Email/set needs no submission (RFC 8621); a receive-only mailbox still saves drafts.
      const { submission } = await ctx.client.session();
      const identity = submission ? await identityFor(ctx.client) : { email: ctx.client.account };
      const draft = await draftOf(ctx.client, args, list, identity);
      const { d } = await ctx.client.call([["Email/set", { create: { draft } }, "d"]]);
      const created = d?.created?.draft;
      if (!created)
        throw new ToolError(
          `Mailbux did not save the draft: ${d?.notCreated?.draft?.type ?? "error"}`,
        );
      return { draft_id: created.id, thread_id: created.threadId ?? null };
    },
  },
  {
    name: "mailbux_send",
    description:
      "Send an email from the mailbox (saved to Sent). Confirm recipients and content with the user first. Pass `draft_id` to send a saved draft instead.",
    inputSchema: { ...compose, properties: { ...compose.properties, draft_id: id } },
    send: true,
    run: async (args, ctx) => {
      const { submission } = await ctx.client.session();
      if (!submission)
        throw new ToolError("This Mailbux mailbox cannot send email (submission is not enabled).");
      const list = await mailboxes(ctx.client);
      const identity = await identityFor(ctx.client);
      const drafts = roleOf(list, "drafts");
      const sent = roleOf(list, "sent");
      const calls = [];
      let emailRef = args.draft_id;
      let envelope = {
        to: args.to ?? [],
        cc: args.cc ?? [],
        bcc: (args.bcc ?? []).length,
        reply: Boolean(args.reply_to),
      };
      if (emailRef) {
        // The server sends the draft's own headers: the approval and audit show those, never
        // recipients passed next to the id.
        const extra = DRAFT_FIELDS.filter((field) => args[field] !== undefined);
        if (extra.length)
          throw new ToolError(
            `A saved draft is sent as it is: leave out ${extra.join(", ")}, or create a new draft.`,
          );
        const { g } = await ctx.client.call([
          [
            "Email/get",
            {
              ids: [emailRef],
              properties: ["to", "cc", "bcc", "subject", "keywords", "mailboxIds"],
            },
            "g",
          ],
        ]);
        const d = g?.list?.[0];
        if (!d) throw new ToolError(`There is no draft "${emailRef}".`);
        if (!d.keywords?.$draft || (drafts && !d.mailboxIds?.[drafts]))
          throw new ToolError(`"${emailRef}" is not a draft in Drafts.`);
        if (!d.to?.length && !d.cc?.length && !d.bcc?.length)
          throw new ToolError("This draft has no recipients.");
        envelope = {
          to: shown(d.to ?? []),
          cc: shown(d.cc ?? []),
          bcc: (d.bcc ?? []).length,
          reply: false,
        };
      } else {
        const draft = await draftOf(ctx.client, args, list, identity);
        if (!draft.to.length && !draft.cc.length && !draft.bcc.length)
          throw new ToolError("Add at least one recipient.");
        envelope = { ...envelope, to: shown(draft.to), cc: shown(draft.cc), bcc: draft.bcc.length };
        calls.push(["Email/set", { create: { draft } }, "d"]);
        emailRef = "#draft";
      }
      // An email must stay in at least one mailbox (RFC 8621): it leaves Drafts only for Sent.
      const after = {
        "keywords/$draft": null,
        ...(drafts && sent ? { [`mailboxIds/${drafts}`]: null } : {}),
        ...(sent ? { [`mailboxIds/${sent}`]: true } : {}),
      };
      calls.push([
        "EmailSubmission/set",
        {
          create: { send: { identityId: identity.id, emailId: emailRef } },
          onSuccessUpdateEmail: { "#send": after },
        },
        "s",
      ]);
      return ctx.submit(envelope, async () => {
        const result = await ctx.client.call(calls, [CORE, MAIL, SUBMISSION]);
        if (result.d && !result.d.created?.draft)
          throw new ToolError(
            `Mailbux did not accept the email: ${result.d.notCreated?.draft?.type ?? "error"}`,
          );
        const submission = result.s?.created?.send;
        if (!submission)
          throw new ToolError(
            `Mailbux did not send it: ${result.s?.notCreated?.send?.type ?? "error"}${result.s?.notCreated?.send?.description ? ` (${String(result.s.notCreated.send.description).slice(0, 300)})` : ""}`,
          );
        return {
          sent: true,
          submission_id: submission.id,
          email_id: result.d?.created?.draft?.id ?? args.draft_id,
        };
      });
    },
  },
];

const publicTool = ({ name, description, inputSchema, annotations }) => ({
  name,
  description,
  inputSchema,
  ...(annotations ? { annotations } : {}),
});

/**
 * The /mailbux/* routes for gateway.mjs. `allow(kind, key)` is the gateway's limiter (calls,
 * sends, verify per mailbox). `fetchFn` is the only network access, pinned to Mailbux hosts.
 */
export function createMailbux({
  fetchFn = fetch,
  log = console.log,
  now = Date.now,
  allow,
  sendLimit = 30,
}) {
  const sessions = new Map();
  const client = (account) => createJmapClient(account, { fetchFn, now, sessions });
  const audit = (entry) =>
    log(
      JSON.stringify({
        audit: "krypton-mailbux.send",
        at: new Date(now()).toISOString(),
        ...entry,
      }),
    );

  function pick(accounts, wanted) {
    if (!wanted) return accounts[0];
    const found = accounts.find((row) => row.user === wanted.trim().toLowerCase());
    if (!found) throw new ToolError(`"${wanted}" is not connected. Use mailbux_list_accounts.`);
    return found;
  }

  async function callTool(params, accounts) {
    const tool = MAILBUX_TOOLS.find((entry) => entry.name === params?.name);
    if (!tool) return null;
    try {
      const args = validate(tool.inputSchema, params.arguments ?? {});
      if (tool.local)
        return toolJson(await tool.run(args, { accounts: accounts.map((row) => row.user) }));
      const account = pick(accounts, args.account);
      if (!allow("calls", `mailbux:${keyOf(account)}`))
        return toolText("Too many Mailbux calls this minute. Wait a moment and retry.", true);
      const submit = async (envelope, fn) => {
        if (!allow("sends", `mailbux:${keyOf(account)}`))
          throw new ToolError(
            `Send limit reached (${sendLimit} an hour for this mailbox). Try again later.`,
          );
        const recipients = {
          to: envelope.to,
          cc: envelope.cc,
          bcc_count: envelope.bcc,
          reply: envelope.reply,
        };
        try {
          const result = await fn();
          audit({
            account: account.user,
            ok: true,
            submission_id: result.submission_id,
            ...recipients,
          });
          return result;
        } catch (error) {
          audit({
            account: account.user,
            ok: false,
            error: error instanceof ToolError ? "refused" : (error?.name ?? "Error"),
            ...recipients,
          });
          throw error;
        }
      };
      return toolJson(await tool.run(args, { client: client(account), submit }));
    } catch (error) {
      if (error instanceof ToolError) return toolText(error.message, true);
      // Unexpected: log the tool and error class only, never arguments or credentials.
      log(`krypton-mailbux: ${tool.name} failed: ${error?.code ?? error?.name ?? "Error"}`);
      return toolText("Mailbux is unavailable right now. Try again later.", true);
    }
  }

  async function handleRpc(message, accounts) {
    const rpcId = message?.id ?? null;
    const reply = (result) => ({ jsonrpc: "2.0", id: rpcId, result });
    const fail = (code, text) => ({ jsonrpc: "2.0", id: rpcId, error: { code, message: text } });
    if (Array.isArray(message) || message?.jsonrpc !== "2.0" || typeof message.method !== "string")
      return fail(-32600, "Invalid Request");
    if (!("id" in message)) return null;
    switch (message.method) {
      case "initialize": {
        const requested = message.params?.protocolVersion;
        return reply({
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "krypton-mailbux", version: "1.0.0" },
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: MAILBUX_TOOLS.map(publicTool) });
      case "tools/call": {
        const result = await callTool(message.params, accounts);
        return result ? reply(result) : fail(-32602, `Unknown tool: ${message.params?.name}`);
      }
      default:
        return fail(-32601, "Method not found");
    }
  }

  /** The api's check before it saves a mailbox: a real JMAP session fetch with the password. */
  async function verify(accounts) {
    if (accounts.length !== 1) return { status: 400, body: { ok: false, code: "format" } };
    const [account] = accounts;
    if (!allow("verify", `mailbux:${account.user}`))
      return { status: 429, body: { ok: false, code: "rate_limited" } };
    try {
      await createJmapClient(account, { fetchFn, now }).session();
      return { status: 200, body: { ok: true } };
    } catch (error) {
      if (error instanceof AuthError) return { status: 401, body: { ok: false, code: "auth" } };
      if (error?.cause === "no_mail") return { status: 401, body: { ok: false, code: "no_mail" } };
      return { status: 503, body: { ok: false, code: "unavailable" } };
    }
  }

  return async function route(req, res, url) {
    if (url.pathname !== "/mailbux/mcp" && url.pathname !== "/mailbux/verify")
      return send(res, 404, { error: "Not found" });
    const accounts = parseMailbuxCredential(req.headers.authorization);
    if (!accounts)
      return send(
        res,
        401,
        { error: "Unauthorized" },
        { "www-authenticate": 'Bearer realm="krypton-mailbux"' },
      );
    if (req.method !== "POST") return send(res, 405, { error: "Use POST" }, { allow: "POST" });
    if (url.pathname === "/mailbux/verify") {
      const result = await verify(accounts);
      return send(res, result.status, result.body);
    }
    let message;
    try {
      message = JSON.parse((await readBody(req, MAX_BODY_BYTES)).toString("utf8"));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      return send(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
    }
    const reply = await handleRpc(message, accounts);
    return reply ? send(res, 200, reply) : send(res, 202);
  };
}
