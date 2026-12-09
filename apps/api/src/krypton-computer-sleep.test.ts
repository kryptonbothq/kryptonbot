// Krypton fork, October 2026: Settings, Computer, "Sleep when idle" route.
import { setKryptonComputerSleepResolver } from "@krypton/adapters";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KRYPTON_COMPUTER_SLEEP_PATH,
  mountKryptonComputerSleepRoutes,
  parseSleepChange,
} from "./krypton-computer-sleep.js";

const WEB = "https://app.example.com";
const actor = { userId: "u1", spaceId: "s1" };

function setup({ role = "owner", stored = null as boolean | null, signedIn = true } = {}) {
  let choice = stored;
  const prisma = {
    space: { findUnique: vi.fn(async () => ({ organizationId: "org1" })) },
    member: { findUnique: vi.fn(async () => ({ role })) },
    kryptonComputerSetting: {
      findUnique: vi.fn(async () => (choice === null ? null : { sleepWhenIdle: choice })),
      upsert: vi.fn(async ({ update }: { update: { sleepWhenIdle: boolean } }) => {
        choice = update.sleepWhenIdle;
        return {};
      }),
    },
  };
  const app = new Hono();
  mountKryptonComputerSleepRoutes(app, {
    prisma: prisma as never,
    webOrigin: WEB,
    sessionActor: async () => (signedIn ? (actor as never) : null),
  });
  const put = (body: unknown, headers: Record<string, string> = { origin: WEB }) =>
    app.request(KRYPTON_COMPUTER_SLEEP_PATH, {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { app, prisma, put };
}

afterEach(() => {
  setKryptonComputerSleepResolver(undefined);
  vi.unstubAllEnvs();
});

describe("computer sleep route", () => {
  it("answers on by default with the deployment minutes", async () => {
    vi.stubEnv("KRYPTON_COMPUTER_IDLE_MINUTES", "15");
    const { app } = setup();
    const response = await app.request(KRYPTON_COMPUTER_SLEEP_PATH);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      enabled: true,
      idleMinutes: 15,
      locked: null,
      canManage: true,
    });
  });

  it("needs a session", async () => {
    const { app, put } = setup({ signedIn: false });
    expect((await app.request(KRYPTON_COMPUTER_SLEEP_PATH)).status).toBe(401);
    expect((await put({ enabled: false })).status).toBe(401);
  });

  it("lets the owner switch it from the web app or the mobile app", async () => {
    vi.stubEnv("KRYPTON_COMPUTER_IDLE_MINUTES", "15");
    const { put, prisma } = setup();
    const web = await put({ enabled: false });
    expect(web.status).toBe(200);
    expect((await web.json()).enabled).toBe(false);
    const mobile = await put({ enabled: true }, { authorization: "Bearer token" });
    expect(mobile.status).toBe(200);
    expect(prisma.kryptonComputerSetting.upsert).toHaveBeenCalledTimes(2);
  });

  it("refuses other origins, members who are not the owner, and bad bodies", async () => {
    const { put, prisma } = setup();
    expect((await put({ enabled: false }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await put({ enabled: false }, {})).status).toBe(403);
    expect((await put({ enabled: "no" })).status).toBe(400);
    expect((await put({ enabled: false, extra: 1 })).status).toBe(400);
    const member = setup({ role: "member" });
    expect((await member.put({ enabled: false })).status).toBe(403);
    expect(prisma.kryptonComputerSetting.upsert).not.toHaveBeenCalled();
  });

  it("refuses a change while the setting is locked", async () => {
    setKryptonComputerSleepResolver(async (input) => ({
      enabled: false,
      idleMinutes: 0,
      locked: "plan",
      choice: input.choice,
    }));
    const { app, put } = setup();
    expect(await (await app.request(KRYPTON_COMPUTER_SLEEP_PATH)).json()).toEqual({
      enabled: false,
      idleMinutes: 0,
      locked: "plan",
      canManage: false,
    });
    expect((await put({ enabled: true })).status).toBe(409);
  });

  it("answers 503 instead of throwing when the database fails", async () => {
    const { app, prisma } = setup();
    prisma.space.findUnique.mockRejectedValueOnce(new Error("db down"));
    expect((await app.request(KRYPTON_COMPUTER_SLEEP_PATH)).status).toBe(503);
  });

  it("parses only { enabled: boolean }", () => {
    expect(parseSleepChange('{"enabled":true}')).toEqual({ enabled: true });
    for (const bad of [null, "", "[]", "{}", '{"enabled":1}', "nope"])
      expect(parseSleepChange(bad)).toBeNull();
  });
});
