// Krypton fork, November 2026: Mailbux Management API. The token check (mocked gateway), encrypted
// per-member storage, that the token never comes back, isolation between members, and the
// create-and-attach callback: cap, authorisation by the member's own stored credential.
import type { Actor } from "@krypton/contracts";
import {
  KRYPTON_MAILBUX_ENDPOINT,
  KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT,
  KRYPTON_MAILBUX_MANAGEMENT_SLUG,
  KRYPTON_MAILBUX_MANAGEMENT_VERIFY_URL,
  KRYPTON_MAILBUX_MAX_ACCOUNTS,
  KRYPTON_MAILBUX_SLUG,
  KRYPTON_MAILBUX_VERIFY_URL,
} from "@krypton/contracts";
import {
  kryptonMailbuxManagementSpaceAssignment,
  kryptonMailbuxPrivateEndpoint,
  kryptonMailbuxSpaceAssignment,
} from "@krypton/db";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma, fakeSecrets } from "./krypton-mail.fake.js";
import { mountKryptonMailbuxRoutes } from "./krypton-mailbux.js";
import {
  kryptonMailbuxManagementCredential,
  mountKryptonMailbuxManagementRoutes,
} from "./krypton-mailbux-management.js";

const WEB = "https://app.krypton.test";
const TOKEN = "mbx_live_0123456789abcdefTOKEN";
const OTHER_TOKEN = "mbx_live_zzzzzzzzzzzzzzzzOTHER";
const APP_PASSWORD = "Bot-app-pass-1234";
const ROUTE = "/api/v1/krypton/mailbux-management";

const actor = (spaceId: string, userId: string): Actor => ({
  userId,
  spaceId,
  email: "customer@krypton.test",
  isDeploymentOwner: false,
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The gateway (mocked): the token check and the app-password login check. */
function gatewayFake() {
  const state = { management: { status: 200, code: "" }, mailbox: { status: 200, code: "" } };
  const calls: Array<{ url: string; auth: string }> = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    calls.push({
      url: href,
      auth: String((init?.headers as Record<string, string>)?.authorization),
    });
    const side = href === KRYPTON_MAILBUX_MANAGEMENT_VERIFY_URL ? state.management : state.mailbox;
    return side.status === 200
      ? json({ ok: true })
      : json({ ok: false, code: side.code }, side.status);
  });
  return { state, calls, fetchFn };
}

let current:
  | { prisma: ReturnType<typeof fakePrisma>; secrets: ReturnType<typeof fakeSecrets> }
  | undefined;

function mount() {
  const prisma = fakePrisma();
  const secrets = fakeSecrets();
  const app = new Hono();
  const gateway = gatewayFake();
  let clock = 0;
  let spaceId = "space-pro";
  let userId = "user-1";
  const deps = {
    prisma: prisma as never,
    secrets,
    sessionActor: async () => actor(spaceId, userId),
    webOrigin: WEB,
    fetch: gateway.fetchFn as never,
    now: () => clock,
  };
  const attacher = mountKryptonMailbuxRoutes(app, deps)!;
  mountKryptonMailbuxManagementRoutes(app, { ...deps, attacher });
  const context = {
    app,
    prisma,
    secrets,
    gateway,
    setUser: (next: string, space = "space-pro") => {
      userId = next;
      spaceId = space;
    },
    nextMinute: () => {
      clock += 61_000;
    },
  };
  current = context;
  return context;
}

const post = (app: Hono, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`${ROUTE}${path}`, {
    method: "POST",
    headers: { origin: WEB, "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const connect = (app: Hono, token = TOKEN) => post(app, "/connect", { token });
const status = async (app: Hono) => (await app.request(ROUTE)).json();
/**
 * The credential a gateway would present: the one stored for that member when it holds this token
 * (it carries a random nonce), else a forgery built from the ids and token alone.
 */
const bearer = (spaceId: string, userId: string, token = TOKEN) => {
  for (const record of current?.prisma.secrets ?? []) {
    const plain = current?.secrets.plain.get(record.ciphertext as string);
    const stored = plain ? (JSON.parse(plain) as { secret?: string }).secret : undefined;
    if (!stored) continue;
    try {
      const value = JSON.parse(Buffer.from(stored, "base64url").toString()) as Record<
        string,
        string
      >;
      if (value.token === token && value.spaceId === spaceId && value.userId === userId)
        return `Bearer ${stored}`;
    } catch {
      // not a management credential
    }
  }
  return `Bearer ${kryptonMailbuxManagementCredential(token, { spaceId, userId })}`;
};
const attach = (app: Hono, auth: string, body: unknown) =>
  post(app, "/attach", body, { authorization: auth, origin: "" });

/** Fills the member's Mailbux row to the cap (rows written directly; logins are not checked). */
async function fillMailboxes(
  app: Hono,
  gateway: ReturnType<typeof gatewayFake>,
  count: number,
  nextMinute: () => void,
) {
  for (let i = 0; i < count; i++) {
    if (i % 4 === 0) nextMinute();
    const response = await app.request("/api/v1/krypton/mailbux/connect", {
      method: "POST",
      headers: { origin: WEB, "content-type": "application/json" },
      body: JSON.stringify({ address: `box${i}@acme.io`, appPassword: `Pass-word-${i}-xyz` }),
    });
    expect(response.status).toBe(200);
  }
  void gateway;
}

beforeEach(() => {});
afterEach(() => {
  delete process.env.KRYPTON_MAILBUX_ENABLED;
  vi.restoreAllMocks();
});

describe("Mailbux Management API connect", () => {
  it("checks the token on the gateway once, stores it encrypted on the member's own row, and never returns it", async () => {
    const { app, prisma, secrets, gateway } = mount();
    expect(await status(app)).toEqual({ connected: false, state: null, connectedAt: null });
    const response = await connect(app);
    expect(response.status).toBe(200);
    expect(await response.clone().json()).toEqual({ connected: true });
    expect(gateway.calls).toHaveLength(1);
    expect(gateway.calls[0]?.url).toBe(KRYPTON_MAILBUX_MANAGEMENT_VERIFY_URL);
    // Verified with the token alone (no member ids), stored with the member as owner.
    expect(
      JSON.parse(Buffer.from(gateway.calls[0]!.auth.slice(7), "base64url").toString()),
    ).toEqual({
      token: TOKEN,
    });
    expect(prisma.servers).toHaveLength(1);
    const row = prisma.servers[0]!;
    expect(row).toMatchObject({
      slug: KRYPTON_MAILBUX_MANAGEMENT_SLUG,
      endpoint: KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT,
      userId: "user-1",
      spaceId: "space-pro",
      enabled: true,
    });
    const record = prisma.secrets.find((item) => item.id === row.secretId)!;
    expect(String(record.ciphertext)).not.toContain(TOKEN);
    const material = JSON.parse(secrets.plain.get(record.ciphertext as string)!) as {
      secret: string;
    };
    expect(JSON.parse(Buffer.from(material.secret, "base64url").toString())).toEqual({
      token: TOKEN,
      spaceId: "space-pro",
      userId: "user-1",
      nonce: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    const shown = JSON.stringify([await status(app), await response.clone().text()]);
    expect(shown).not.toContain(TOKEN);
    expect(await status(app)).toMatchObject({ connected: true, state: "ok" });
  });

  it("replaces the token on a second connect and removes the old secret", async () => {
    const { app, prisma, nextMinute } = mount();
    await connect(app);
    nextMinute();
    await connect(app, OTHER_TOKEN);
    expect(prisma.servers).toHaveLength(1);
    expect(prisma.secrets).toHaveLength(1);
  });

  it.each([
    [401, "auth", 401],
    [403, "mailbux_plan", 403],
    [429, "rate_limited", 429],
    [503, "unavailable", 502],
  ])(
    "a gateway answer of %i (%s) saves nothing and says why",
    async (gatewayStatus, code, expected) => {
      const { app, prisma, gateway } = mount();
      gateway.state.management = { status: gatewayStatus, code };
      const response = await connect(app);
      expect(response.status).toBe(expected);
      expect((await response.json()).reason).toBe(code);
      expect(prisma.servers).toHaveLength(0);
      expect(prisma.secrets).toHaveLength(0);
    },
  );

  it("refuses a token that is not a token, a foreign origin and a signed-out caller", async () => {
    const { app, gateway } = mount();
    expect((await connect(app, "short")).status).toBe(400);
    expect(
      (await post(app, "/connect", { token: TOKEN }, { origin: "https://evil.test" })).status,
    ).toBe(403);
    expect(gateway.calls).toHaveLength(0);
    const signedOut = new Hono();
    mountKryptonMailbuxManagementRoutes(signedOut, {
      prisma: fakePrisma() as never,
      secrets: fakeSecrets(),
      sessionActor: async () => null,
      webOrigin: WEB,
      attacher: {
        attach: vi.fn(),
        hasRoom: vi.fn(),
        serial: (_k: string, fn: () => unknown) => fn(),
      } as never,
    });
    expect((await connect(signedOut as Hono)).status).toBe(401);
  });

  it("limits token checks to 5 a minute per workspace", async () => {
    const { app, gateway, nextMinute } = mount();
    for (let i = 0; i < 5; i++) expect((await connect(app)).status).toBe(200);
    expect((await connect(app)).status).toBe(429);
    nextMinute();
    expect((await connect(app)).status).toBe(200);
    expect(gateway.calls).toHaveLength(6);
  });

  it("is the member's own: another member sees nothing and cannot remove it", async () => {
    const { app, prisma, setUser } = mount();
    await connect(app);
    setUser("user-2");
    expect(await status(app)).toEqual({ connected: false, state: null, connectedAt: null });
    expect((await post(app, "/disconnect")).status).toBe(200);
    expect(prisma.servers).toHaveLength(1);
    setUser("user-1");
    expect((await post(app, "/disconnect")).status).toBe(200);
    expect(prisma.servers).toHaveLength(0);
    expect(prisma.secrets).toHaveLength(0);
  });

  it("is off with KRYPTON_MAILBUX_ENABLED=false, on otherwise", async () => {
    expect((await connect(mount().app)).status).toBe(200);
    process.env.KRYPTON_MAILBUX_ENABLED = "false";
    expect((await connect(mount().app)).status).toBe(404);
  });
});

describe("Mailbux Management API attach (create-and-attach callback)", () => {
  async function connected() {
    const ctx = mount();
    await connect(ctx.app);
    ctx.gateway.calls.length = 0;
    return ctx;
  }
  const attachBody = { phase: "attach", address: "bot@acme.io", appPassword: APP_PASSWORD };

  it("connects the new mailbox as the member's own Mailbux mailbox after one real login check", async () => {
    const { app, prisma, secrets, gateway } = await connected();
    const response = await attach(app, bearer("space-pro", "user-1"), attachBody);
    expect(await response.json()).toEqual({ ok: true, address: "bot@acme.io", count: 1 });
    expect(gateway.calls.map((call) => call.url)).toEqual([KRYPTON_MAILBUX_VERIFY_URL]);
    const mailboxRow = prisma.servers.find((row) => row.slug === KRYPTON_MAILBUX_SLUG)!;
    expect(mailboxRow).toMatchObject({
      userId: "user-1",
      spaceId: "space-pro",
      endpoint: KRYPTON_MAILBUX_ENDPOINT,
    });
    const record = prisma.secrets.find((item) => item.id === mailboxRow.secretId)!;
    const material = JSON.parse(secrets.plain.get(record.ciphertext as string)!) as {
      secret: string;
    };
    expect(JSON.parse(Buffer.from(material.secret, "base64url").toString()).accounts).toEqual([
      { user: "bot@acme.io", pass: APP_PASSWORD },
    ]);
    const listed = await app.request("/api/v1/krypton/mailbux");
    expect(JSON.stringify(await listed.json())).not.toContain(APP_PASSWORD);
  });

  it("check says whether the member still has room, before anything is created", async () => {
    const { app, gateway, nextMinute } = await connected();
    expect((await attach(app, bearer("space-pro", "user-1"), { phase: "check" })).status).toBe(200);
    await fillMailboxes(app, gateway, KRYPTON_MAILBUX_MAX_ACCOUNTS, nextMinute);
    const full = await attach(app, bearer("space-pro", "user-1"), { phase: "check" });
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ ok: false, reason: "limit" });
    nextMinute();
    const refused = await attach(app, bearer("space-pro", "user-1"), attachBody);
    expect(refused.status).toBe(409);
  });

  it("a mailbox the member already holds can be connected again at the cap", async () => {
    const { app, gateway, nextMinute } = await connected();
    expect((await attach(app, bearer("space-pro", "user-1"), attachBody)).status).toBe(200);
    await fillMailboxes(app, gateway, KRYPTON_MAILBUX_MAX_ACCOUNTS - 1, nextMinute);
    const held = { phase: "check", address: "bot@acme.io" };
    expect((await attach(app, bearer("space-pro", "user-1"), held)).status).toBe(200);
    const other = { phase: "check", address: "new@acme.io" };
    expect((await attach(app, bearer("space-pro", "user-1"), other)).status).toBe(409);
  });

  it("someone with the same token and the member's ids but not the stored credential is refused", async () => {
    const { app } = await connected();
    const forged = `Bearer ${kryptonMailbuxManagementCredential(TOKEN, { spaceId: "space-pro", userId: "user-1" })}`;
    expect((await attach(app, forged, attachBody)).status).toBe(401);
  });

  it("failed tries are counted before any lookup, per claimed workspace", async () => {
    const { app, prisma } = await connected();
    const forged = `Bearer ${kryptonMailbuxManagementCredential(TOKEN, { spaceId: "space-x", userId: "u" })}`;
    prisma.mcpServer.findFirst.mockClear();
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) statuses.push((await attach(app, forged, attachBody)).status);
    expect(statuses.slice(0, 20).every((code) => code === 401)).toBe(true);
    expect(statuses.slice(20).every((code) => code === 429)).toBe(true);
    expect(prisma.mcpServer.findFirst.mock.calls.length).toBeLessThanOrEqual(20);
  });

  it("two attaches at once both land (the member's write queue)", async () => {
    const { app, prisma, secrets } = await connected();
    const [a, b] = await Promise.all([
      attach(app, bearer("space-pro", "user-1"), attachBody),
      attach(app, bearer("space-pro", "user-1"), { ...attachBody, address: "bot2@acme.io" }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const row = prisma.servers.find((item) => item.slug === KRYPTON_MAILBUX_SLUG)!;
    const record = prisma.secrets.find((item) => item.id === row.secretId)!;
    const material = JSON.parse(secrets.plain.get(record.ciphertext as string)!) as {
      secret: string;
    };
    expect(JSON.parse(Buffer.from(material.secret, "base64url").toString()).accounts).toHaveLength(
      2,
    );
  });

  it("a login the gateway refuses attaches nothing", async () => {
    const { app, prisma, gateway } = await connected();
    gateway.state.mailbox = { status: 401, code: "auth" };
    const response = await attach(app, bearer("space-pro", "user-1"), attachBody);
    expect(response.status).toBe(502);
    expect((await response.json()).reason).toBe("auth");
    expect(prisma.servers.some((row) => row.slug === KRYPTON_MAILBUX_SLUG)).toBe(false);
  });

  it("only the member's own stored credential authorises it: wrong token, other member, forged ids, cookie, no row", async () => {
    const { app, prisma } = await connected();
    expect((await attach(app, bearer("space-pro", "user-1", OTHER_TOKEN), attachBody)).status).toBe(
      401,
    );
    expect((await attach(app, bearer("space-pro", "user-2"), attachBody)).status).toBe(401);
    expect((await attach(app, bearer("space-other", "user-1"), attachBody)).status).toBe(401);
    expect((await attach(app, "Bearer nonsense", attachBody)).status).toBe(401);
    expect((await attach(app, "", attachBody)).status).toBe(401);
    const cookie = await post(app, "/attach", attachBody, {
      authorization: bearer("space-pro", "user-1"),
      cookie: "session=x",
    });
    expect(cookie.status).toBe(400);
    expect(prisma.servers.some((row) => row.slug === KRYPTON_MAILBUX_SLUG)).toBe(false);
  });

  it("refuses a bad address or app password and an unknown phase", async () => {
    const { app } = await connected();
    const auth = bearer("space-pro", "user-1");
    expect((await attach(app, auth, { ...attachBody, address: "not-an-address" })).status).toBe(
      400,
    );
    expect((await attach(app, auth, { ...attachBody, appPassword: "short" })).status).toBe(400);
    expect((await attach(app, auth, { ...attachBody, phase: "other" })).status).toBe(400);
  });
});

describe("Mailbux Management API hooks", () => {
  const row = {
    id: "mcp-1",
    spaceId: "space-pro",
    userId: "user-1",
    slug: KRYPTON_MAILBUX_MANAGEMENT_SLUG,
    endpoint: KRYPTON_MAILBUX_MANAGEMENT_ENDPOINT,
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("is reachable only as the exact row", () => {
    expect(kryptonMailbuxPrivateEndpoint(row)).toBe(true);
    expect(kryptonMailbuxPrivateEndpoint({ ...row, slug: "mailbux-management" })).toBe(false);
    expect(
      kryptonMailbuxPrivateEndpoint({ ...row, endpoint: `${KRYPTON_MAILBUX_ENDPOINT}x` }),
    ).toBe(false);
    expect(kryptonMailbuxPrivateEndpoint(row)).toBe(true);
    process.env.KRYPTON_MAILBUX_ENABLED = "false";
    expect(kryptonMailbuxPrivateEndpoint(row)).toBe(false);
  });

  it("reaches only its own member's bots", async () => {
    const db = { mcpServer: { findMany: vi.fn(async () => [row]) } };
    const own = await kryptonMailbuxManagementSpaceAssignment(db as never, {
      spaceId: "space-pro",
      userId: "user-1",
      botId: "bot-1",
    });
    expect(own?.serverId).toBe("mcp-1");
    expect(db.mcpServer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "user-1", slug: KRYPTON_MAILBUX_MANAGEMENT_SLUG }),
      }),
    );
    expect(
      await kryptonMailbuxManagementSpaceAssignment(db as never, {
        spaceId: "space-pro",
        userId: "user-2",
        botId: "b",
      }),
    ).toBeNull();
    expect(
      await kryptonMailbuxManagementSpaceAssignment(db as never, {
        spaceId: "space-pro",
        userId: "user-1",
      }),
    ).toBeNull();
    // The Mailbux mailbox assignment does not pick up the management row.
    expect(
      await kryptonMailbuxSpaceAssignment(db as never, {
        spaceId: "space-pro",
        userId: "user-1",
        botId: "b",
      }),
    ).toBeNull();
  });
});
