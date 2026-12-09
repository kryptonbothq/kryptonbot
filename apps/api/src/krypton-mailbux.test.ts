// Krypton fork, October 2026: Mailbux (JMAP, app password): the flag, the mocked
// session check, several mailboxes on one encrypted row, removal, and that passwords never come back.
import type { Actor } from "@krypton/contracts";
import {
  KRYPTON_MAILBUX_ENDPOINT,
  KRYPTON_MAILBUX_LEGACY_SLUG,
  KRYPTON_MAILBUX_MAX_ACCOUNTS,
  KRYPTON_MAILBUX_SLUG,
  KRYPTON_MAILBUX_VERIFY_URL,
  kryptonMailbuxAppPassword,
} from "@krypton/contracts";
import { kryptonMailbuxPrivateEndpoint, kryptonMailbuxSpaceAssignment } from "@krypton/db";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma, fakeSecrets } from "./krypton-mail.fake.js";
import {
  kryptonMailbuxCredential,
  kryptonMailbuxVerify,
  mountKryptonMailbuxRoutes,
  saveKryptonMailboxes,
} from "./krypton-mailbux.js";

const WEB = "https://app.krypton.test";
const ANNA = { user: "anna@acme.io", pass: "Ab3-secret-Pass" };
const BOB = { user: "bob@acme.io", pass: "Zz9-other-Pass" };

const actor = (spaceId: string): Actor => ({
  userId: "user-1",
  spaceId,
  email: "customer@krypton.test",
  isDeploymentOwner: false,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mount() {
  const prisma = fakePrisma();
  const secrets = fakeSecrets();
  const app = new Hono();
  const gateway = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    json({ ok: true }),
  );
  let clock = 0;
  let spaceId = "space-pro";
  let userId = "user-1";
  mountKryptonMailbuxRoutes(app, {
    prisma: prisma as never,
    secrets,
    sessionActor: async () => ({ ...actor(spaceId), userId }),
    webOrigin: WEB,
    fetch: gateway as never,
    now: () => clock,
  });
  return {
    app,
    prisma,
    secrets,
    gateway,
    setSpace: (next: string) => {
      spaceId = next;
    },
    setUser: (next: string) => {
      userId = next;
    },
    /** A new minute: the per-workspace connect limit starts over. */
    nextMinute: () => {
      clock += 61_000;
    },
  };
}

const post = (app: Hono, path: string, body?: unknown, origin = WEB) =>
  app.request(`/api/v1/krypton/mailbux${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const connect = (app: Hono, account = ANNA) =>
  post(app, "/connect", { address: account.user, appPassword: account.pass });
const status = async (app: Hono) => (await app.request("/api/v1/krypton/mailbux")).json();

/** The mailboxes held in the row's (fake-)encrypted secret. */
function held(secrets: ReturnType<typeof fakeSecrets>, prisma: ReturnType<typeof fakePrisma>) {
  const secretId = prisma.servers[0]?.secretId as string;
  const record = prisma.secrets.find((row) => row.id === secretId)!;
  const material = JSON.parse(secrets.plain.get(record.ciphertext as string)!) as {
    secret: string;
  };
  return JSON.parse(Buffer.from(material.secret, "base64url").toString()).accounts;
}

beforeEach(() => {});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Krypton Mailbux routes", () => {
  it("mounts nothing only when KRYPTON_MAILBUX_ENABLED is false", async () => {
    process.env.KRYPTON_MAILBUX_ENABLED = "false";
    const { app } = mount();
    expect((await connect(app)).status).toBe(404);
    expect((await app.request("/api/v1/krypton/mailbux")).status).toBe(404);
    delete process.env.KRYPTON_MAILBUX_ENABLED;
  });

  it("connects with no other flag and no plan check", async () => {
    const { app } = mount();
    expect((await connect(app)).status).toBe(200);
    expect((await status(app)).state).toBe("ok");
  });

  it("checks one mailbox with the gateway (mocked) and keeps every mailbox on one encrypted row", async () => {
    const { app, prisma, secrets, gateway } = mount();
    expect((await connect(app)).status).toBe(200);
    const [url, init] = gateway.mock.calls[0]!;
    expect(String(url)).toBe(KRYPTON_MAILBUX_VERIFY_URL);
    // Only the new mailbox goes to the check, never the others.
    expect((init!.headers as Record<string, string>).authorization).toBe(
      `Bearer ${kryptonMailbuxCredential([ANNA])}`,
    );
    expect(await (await connect(app, BOB)).json()).toEqual({
      connected: true,
      address: BOB.user,
      accounts: [ANNA.user, BOB.user],
    });
    expect(prisma.servers).toHaveLength(1);
    expect(prisma.servers[0]).toMatchObject({
      slug: KRYPTON_MAILBUX_SLUG,
      endpoint: KRYPTON_MAILBUX_ENDPOINT,
      spaceId: "space-pro",
      transport: "streamable_http",
    });
    expect(held(secrets, prisma)).toEqual([ANNA, BOB]);
    // The old secret went with the update; nothing stored outside the secret store holds a password.
    expect(prisma.secrets).toHaveLength(1);
    expect(JSON.stringify([prisma.servers, prisma.secrets])).not.toContain(ANNA.pass);
    expect(await status(app)).toEqual({
      connected: true,
      accounts: [ANNA.user, BOB.user],
      legacy: [],
      state: "ok",
      max: KRYPTON_MAILBUX_MAX_ACCOUNTS,
    });
  });

  it("re-adding an address replaces its password; removing one keeps the rest; the last removes the row", async () => {
    const { app, prisma, secrets } = mount();
    await connect(app);
    await connect(app, BOB);
    await connect(app, { ...ANNA, pass: "New-pass-123" });
    expect(held(secrets, prisma)).toEqual([BOB, { ...ANNA, pass: "New-pass-123" }]);
    expect(await (await post(app, "/disconnect", { address: BOB.user })).json()).toEqual({
      disconnected: true,
      accounts: [ANNA.user],
    });
    await post(app, "/disconnect", { address: ANNA.user });
    expect(prisma.servers).toEqual([]);
    expect(prisma.secrets).toEqual([]);
    expect((await status(app)).connected).toBe(false);
  });

  it("isolates members: each member's mailboxes live on their own row and secret", async () => {
    const prisma = fakePrisma();
    const secrets = fakeSecrets();
    const deps = { prisma: prisma as never, secrets };
    const member = (userId: string) => ({ ...actor("space-pro"), userId });
    await saveKryptonMailboxes(deps, member("user-1"), [ANNA]);
    await saveKryptonMailboxes(deps, member("user-2"), [BOB]);
    expect(prisma.servers.map((row) => row.userId).sort()).toEqual(["user-1", "user-2"]);
    for (const userId of ["user-1", "user-2"]) {
      const row = prisma.servers.find((item) => item.userId === userId)!;
      expect(prisma.secrets.find((item) => item.id === row.secretId)!.userId).toBe(userId);
    }
    const aSecret = prisma.servers.find((row) => row.userId === "user-1")!.secretId;
    // B removing all of B's mailboxes leaves A's row and secret alone.
    await saveKryptonMailboxes(deps, member("user-2"), []);
    expect(prisma.servers.map((row) => row.userId)).toEqual(["user-1"]);
    expect(prisma.secrets.map((row) => row.id)).toEqual([aSecret]);
    expect(secrets.plain.get(String(prisma.secrets[0]!.ciphertext)) ?? "").not.toContain(BOB.user);
  });

  it("a legacy row pooling several members' mailboxes stays whole with its row owner only", async () => {
    // Before per-member mailboxes, every member's mailbox went onto one workspace row owned by
    // whoever connected first. No record says who added which mailbox, so nothing is split or
    // deleted: the row stays its owner's, and every other member re-adds their own.
    const { app, prisma, secrets, setUser } = mount();
    await saveKryptonMailboxes(
      { prisma: prisma as never, secrets },
      { ...actor("space-pro"), userId: "user-1" },
      [ANNA, BOB],
    );
    expect((await status(app)).accounts).toEqual([ANNA.user, BOB.user]);
    setUser("user-2");
    expect(await status(app)).toMatchObject({ connected: false, accounts: [] });
    // user-2 removing "their" mailbox never touches the legacy row.
    expect((await post(app, "/disconnect", { address: BOB.user })).status).toBe(200);
    expect(held(secrets, prisma).map((entry: { user: string }) => entry.user)).toEqual([
      ANNA.user,
      BOB.user,
    ]);
    // Re-adding it puts it on user-2's own row; the owner's row keeps its copy.
    expect((await connect(app, BOB)).status).toBe(200);
    expect(prisma.servers.map((row) => row.userId).sort()).toEqual(["user-1", "user-2"]);
    expect((await status(app)).accounts).toEqual([BOB.user]);
    expect(
      await kryptonMailbuxSpaceAssignment(prisma as never, {
        spaceId: "space-pro",
        userId: "user-2",
        botId: "bot-2",
      }),
    ).toMatchObject({ server: { userId: "user-2" } });
  });

  it("never saves over a secret that cannot be opened (the other mailboxes stay)", async () => {
    const { app, prisma, secrets } = mount();
    await connect(app);
    await connect(app, BOB);
    const before = prisma.secrets.map((row) => row.id);
    secrets.load.mockRejectedValue(new Error("key service down"));
    expect((await app.request("/api/v1/krypton/mailbux")).status).toBe(502);
    const added = await connect(app, { user: "carol@acme.io", pass: "Cc7-third-Pass" });
    expect(added.status).toBe(502);
    expect((await post(app, "/disconnect", { address: BOB.user })).status).toBe(502);
    expect(prisma.secrets.map((row) => row.id)).toEqual(before);
    secrets.load.mockImplementation(
      async (ciphertext: string) => secrets.plain.get(ciphertext) ?? "",
    );
    expect(held(secrets, prisma)).toEqual([ANNA, BOB]);
  });

  it("disconnect without an address removes every mailbox", async () => {
    const { app, prisma } = mount();
    await connect(app);
    await connect(app, BOB);
    expect((await post(app, "/disconnect")).status).toBe(200);
    expect(prisma.servers).toEqual([]);
  });

  it("never returns or logs a password", async () => {
    const { getLogger } = await import("@krypton/logging");
    const warn = vi.spyOn(getLogger(), "warn");
    const { app } = mount();
    for (const response of [
      await connect(app),
      await app.request("/api/v1/krypton/mailbux"),
      await post(app, "/disconnect", { address: ANNA.user }),
    ])
      expect(await response.text()).not.toContain(ANNA.pass);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(ANNA.pass);
  });

  it("connects in any workspace", async () => {
    const { app, prisma, setSpace } = mount();
    setSpace("space-free");
    expect((await connect(app)).status).toBe(200);
    expect(prisma.servers).toHaveLength(1);
  });

  it("refuses bad input, other origins, the gateway's answers and repeated tries", async () => {
    const { app, gateway, prisma } = mount();
    for (const body of [
      { address: "nope", appPassword: ANNA.pass },
      { address: ANNA.user, appPassword: "short" },
      { address: ANNA.user, appPassword: "has a space" },
    ])
      expect((await (await post(app, "/connect", body)).json()).reason).toBe("format");
    expect(
      (
        await post(
          app,
          "/connect",
          { address: ANNA.user, appPassword: ANNA.pass },
          "https://evil.test",
        )
      ).status,
    ).toBe(403);
    expect((await post(app, "/disconnect", undefined, "https://evil.test")).status).toBe(403);
    expect((await post(app, "/disconnect", { address: "nope" })).status).toBe(400);
    gateway.mockImplementationOnce(async () => json({ ok: false, code: "auth" }, 401));
    expect((await (await connect(app)).json()).reason).toBe("auth");
    gateway.mockImplementationOnce(async () => json({ ok: false, code: "no_mail" }, 401));
    expect((await (await connect(app)).json()).reason).toBe("no_mail");
    expect(prisma.servers).toEqual([]);
    for (let i = 0; i < 3; i++) expect((await connect(app)).status).toBe(200);
    expect((await connect(app)).status).toBe(429);
  });

  it("holds at most the maximum number of mailboxes", async () => {
    const { app, prisma, secrets, nextMinute } = mount();
    for (let i = 0; i < KRYPTON_MAILBUX_MAX_ACCOUNTS; i++) {
      nextMinute();
      expect(
        (await connect(app, { user: `box${i}@acme.io`, pass: `Pass-number-${i}` })).status,
      ).toBe(200);
    }
    nextMinute();
    const over = await connect(app);
    expect(over.status).toBe(409);
    expect((await over.json()).reason).toBe("limit");
    expect(held(secrets, prisma)).toHaveLength(KRYPTON_MAILBUX_MAX_ACCOUNTS);
  });

  it("a pooled pre-isolation row serves no one; any member removes or re-adds (moves) a mailbox", async () => {
    const { app, prisma, secrets, setUser, nextMinute } = mount();
    // Before isolation: member 1 owned the workspace row and member 2 added Bob's mailbox to it.
    await saveKryptonMailboxes({ prisma: prisma as never, secrets }, actor("space-pro"), [
      ANNA,
      BOB,
    ]);
    Object.assign(prisma.servers[0]!, { slug: KRYPTON_MAILBUX_LEGACY_SLUG, enabled: false });
    for (const userId of ["user-1", "user-2"])
      expect(
        await kryptonMailbuxSpaceAssignment(prisma as never, {
          spaceId: "space-pro",
          userId,
          botId: "bot",
        }),
      ).toBeNull();
    setUser("user-2");
    expect(await status(app)).toMatchObject({
      connected: false,
      accounts: [],
      legacy: [ANNA.user, BOB.user],
    });
    // Member 2 re-adds Bob with its app password: it moves to member 2's own row.
    expect((await connect(app, BOB)).status).toBe(200);
    const own = prisma.servers.find((row) => row.slug === KRYPTON_MAILBUX_SLUG)!;
    expect(own.userId).toBe("user-2");
    const pooled = prisma.servers.find((row) => row.slug === KRYPTON_MAILBUX_LEGACY_SLUG)!;
    expect(pooled.userId).toBe("user-1");
    const pooledSecret = prisma.secrets.find((row) => row.id === pooled.secretId)!;
    expect(pooledSecret.userId).toBe("user-1");
    expect(
      JSON.parse(
        Buffer.from(
          (JSON.parse(secrets.plain.get(pooledSecret.ciphertext as string)!) as { secret: string })
            .secret,
          "base64url",
        ).toString(),
      ).accounts,
    ).toEqual([ANNA]);
    expect(await status(app)).toMatchObject({ accounts: [BOB.user], legacy: [ANNA.user] });
    // Member 1 takes Anna out by name: the emptied pooled row and its secret go.
    setUser("user-1");
    nextMinute();
    expect(await (await post(app, "/disconnect", { address: ANNA.user })).json()).toEqual({
      disconnected: true,
      accounts: [],
    });
    expect(prisma.servers.map((row) => row.slug)).toEqual([KRYPTON_MAILBUX_SLUG]);
    expect(prisma.secrets.some((row) => row.id === pooled.secretId)).toBe(false);
    expect(await status(app)).toMatchObject({ connected: false, legacy: [] });
    // Member 2's own mailbox was never touched.
    setUser("user-2");
    expect(await status(app)).toMatchObject({ connected: true, accounts: [BOB.user] });
  });

  it("treats an unreachable gateway as unavailable", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await kryptonMailbuxVerify("x", down as never)).toBe("unavailable");
    expect(
      await kryptonMailbuxVerify(
        "x",
        vi.fn(async () => json({ ok: false, code: "plan" }, 401)) as never,
      ),
    ).toBe("unavailable");
  });
});

describe("Krypton Mailbux hooks", () => {
  const row = {
    id: "mcp-1",
    spaceId: "space-pro",
    userId: "user-1",
    slug: KRYPTON_MAILBUX_SLUG,
    endpoint: KRYPTON_MAILBUX_ENDPOINT,
    enabled: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it("only the exact Mailbux row may reach the private gateway; Integrations manages it", () => {
    expect(kryptonMailbuxPrivateEndpoint(row)).toBe(true);
    expect(kryptonMailbuxPrivateEndpoint({ ...row, slug: "mailbux" })).toBe(false);
    expect(kryptonMailbuxPrivateEndpoint(row)).toBe(true);
    process.env.KRYPTON_MAILBUX_ENABLED = "false";
    expect(kryptonMailbuxPrivateEndpoint(row)).toBe(false);
    delete process.env.KRYPTON_MAILBUX_ENABLED;
  });

  it("reaches only its member's bots: never another member's bot or MCP key, nor another workspace", async () => {
    const db = { mcpServer: { findMany: vi.fn(async () => [row]) } };
    const owner = row.userId;
    expect(
      await kryptonMailbuxSpaceAssignment(db as never, {
        spaceId: "space-pro",
        userId: owner,
        botId: "bot-1",
      }),
    ).toMatchObject({ serverId: "mcp-1", botId: "bot-1", allowAllTools: true });
    expect(db.mcpServer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: owner }) }),
    );
    for (const botId of ["bot-of-other", "krypton-mcp-key:space-pro"])
      expect(
        await kryptonMailbuxSpaceAssignment(db as never, {
          spaceId: "space-pro",
          userId: "someone-else",
          botId,
        }),
      ).toBeNull();
    expect(
      await kryptonMailbuxSpaceAssignment(db as never, {
        spaceId: "space-other",
        userId: owner,
        botId: "bot-1",
      }),
    ).toBeNull();
    expect(
      await kryptonMailbuxSpaceAssignment(db as never, { spaceId: "space-pro", userId: owner }),
    ).toBeNull();
  });

  it("app passwords: visible characters only, 8 to 256", () => {
    expect(kryptonMailbuxAppPassword(" Ab3-secret-Pass ")).toBe("Ab3-secret-Pass");
    expect(kryptonMailbuxAppPassword("short")).toBeNull();
    expect(kryptonMailbuxAppPassword("a b c d e f g h")).toBeNull();
  });
});
