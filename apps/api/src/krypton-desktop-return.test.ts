// Added for the Krypton fork, November 2026: browser-to-desktop return for Continue with Google / Apple.
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  KRYPTON_DESKTOP_RETURN_CONSUME_PATH,
  KRYPTON_DESKTOP_RETURN_PATH,
  KRYPTON_DESKTOP_RETURN_RATE,
  KRYPTON_DESKTOP_RETURN_SESSION_AGE_MS,
  KRYPTON_DESKTOP_RETURN_TTL_MS,
  kryptonDesktopReturnChallenge,
  kryptonDesktopReturnCodeHash,
  mountKryptonDesktopReturn,
} from "./krypton-desktop-return.js";

vi.mock("@krypton/logging", () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { getLogger: () => logger };
});

const WEB = "https://krypton.test";
const ALICE = { id: "u-alice", email: "alice@krypton.test" };
type Row = {
  id: string;
  codeHash: string;
  userId: string;
  sessionId: string;
  challenge: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
  consumedIp: string | null;
};

let clock = Date.parse("2026-11-01T12:00:00Z");
let rows: Row[];
let sessions: Map<string, { userId: string; expiresAt: Date; createdAt?: Date }>;

function fakePrisma() {
  return {
    kryptonDesktopReturn: {
      count: vi.fn(
        async ({ where }: { where: { userId: string; createdAt: { gte: Date } } }) =>
          rows.filter((r) => r.userId === where.userId && r.createdAt >= where.createdAt.gte)
            .length,
      ),
      create: vi.fn(async ({ data }: { data: Omit<Row, "id" | "consumedAt" | "consumedIp"> }) => {
        const row = { ...data, id: `d-${rows.length + 1}`, consumedAt: null, consumedIp: null };
        rows.push(row);
        return row;
      }),
      findUnique: vi.fn(
        async ({ where }: { where: { codeHash: string } }) =>
          rows.find((r) => r.codeHash === where.codeHash) ?? null,
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; expiresAt: { gt: Date } };
          data: { consumedAt: Date; consumedIp: string | null };
        }) => {
          const row = rows.find(
            (r) => r.id === where.id && !r.consumedAt && r.expiresAt > where.expiresAt.gt,
          );
          if (!row) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
      ),
    },
    session: {
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) => sessions.get(where.id) ?? null,
      ),
    },
  };
}

/** Cookie `web=s-alice` is Alice signed in on the web. */
function fakeAuth() {
  const created: string[] = [];
  const auth = {
    api: {
      getSession: vi.fn(async ({ headers }: { headers: Headers }) => {
        const token = headers.get("cookie")?.match(/web=([\w-]+)/)?.[1];
        const session = token ? sessions.get(token) : undefined;
        if (!token || !session) return null;
        return {
          session: { id: token, createdAt: session.createdAt ?? new Date(clock - 60_000) },
          user: ALICE,
        };
      }),
      kryptonDesktopReturnSession: vi.fn(async ({ body }: { body: { userId: string } }) => {
        created.push(body.userId);
        const headers = new Headers();
        headers.append("set-cookie", `session_token=tok-${body.userId}; Path=/; HttpOnly; Secure`);
        return { headers, response: { ok: true } };
      }),
    },
  };
  return { auth, created };
}

function setup() {
  const app = new Hono();
  const { auth, created } = fakeAuth();
  mountKryptonDesktopReturn(app, {
    prisma: fakePrisma() as never,
    auth,
    webOrigin: WEB,
    now: () => clock,
  });
  return { app, created };
}

const verifier = "v".repeat(43);
const challenge = kryptonDesktopReturnChallenge(verifier);

function ask(app: Hono, init: { cookie?: string; origin?: string; challenge?: string } = {}) {
  return app.request(KRYPTON_DESKTOP_RETURN_PATH, {
    method: "POST",
    headers: {
      origin: init.origin ?? WEB,
      cookie: init.cookie ?? "web=s-alice",
      "content-type": "application/json",
    },
    body: JSON.stringify({ challenge: init.challenge ?? challenge }),
  });
}

function spend(app: Hono, code: string, init: { verifier?: string; origin?: string } = {}) {
  return app.request(KRYPTON_DESKTOP_RETURN_CONSUME_PATH, {
    method: "POST",
    headers: { origin: init.origin ?? WEB, "content-type": "application/json" },
    body: JSON.stringify({ code, verifier: init.verifier ?? verifier }),
  });
}

beforeEach(() => {
  clock = Date.parse("2026-11-01T12:00:00Z");
  rows = [];
  sessions = new Map([["s-alice", { userId: ALICE.id, expiresAt: new Date(clock + 86_400_000) }]]);
});

describe("browser to desktop return", () => {
  it("hands a fresh browser sign-in to the desktop app once, with the verifier", async () => {
    const { app, created } = setup();
    const issued = await ask(app);
    expect(issued.status).toBe(200);
    const { code } = (await issued.json()) as { code: string };
    expect(rows[0]).toMatchObject({ challenge });
    expect(rows[0]?.codeHash).toBe(kryptonDesktopReturnCodeHash(code));
    expect((await spend(app, code, { verifier: "w".repeat(43) })).status).toBe(400);
    const spent = await spend(app, code);
    expect(spent.status).toBe(200);
    expect(spent.headers.get("set-cookie")).toContain("session_token=");
    expect(created).toEqual([ALICE.id]);
    expect((await spend(app, code)).status).toBe(400);
  });

  it("refuses an old browser session, another origin, a bad challenge and an expired code", async () => {
    const { app } = setup();
    sessions.set("s-old", {
      userId: ALICE.id,
      expiresAt: new Date(clock + 86_400_000),
      createdAt: new Date(clock - KRYPTON_DESKTOP_RETURN_SESSION_AGE_MS - 1),
    });
    expect((await ask(app, { cookie: "web=s-old" })).status).toBe(403);
    expect((await ask(app, { origin: "https://evil.test" })).status).toBe(403);
    expect((await ask(app, { cookie: "" })).status).toBe(401);
    expect((await ask(app, { challenge: "short" })).status).toBe(400);
    const { code } = (await (await ask(app)).json()) as { code: string };
    expect((await spend(app, code, { origin: "krypton://" })).status).toBe(403);
    clock += KRYPTON_DESKTOP_RETURN_TTL_MS + 1;
    expect((await spend(app, code)).status).toBe(400);
  });

  it("refuses a code once the browser session it came from is gone", async () => {
    const { app } = setup();
    const { code } = (await (await ask(app)).json()) as { code: string };
    sessions.delete("s-alice");
    expect((await spend(app, code)).status).toBe(400);
  });

  it("rate limits codes per account", async () => {
    const { app } = setup();
    for (let i = 0; i < KRYPTON_DESKTOP_RETURN_RATE.max; i += 1)
      expect((await ask(app)).status).toBe(200);
    expect((await ask(app)).status).toBe(429);
  });
});
