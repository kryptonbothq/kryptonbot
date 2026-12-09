// Krypton, 2026-11-12: the "Protect the computer's browser and screen" setting routes.
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  organizationForMember: vi.fn(),
  kryptonComputerProtection: vi.fn(),
  kryptonSaveComputerProtection: vi.fn(),
}));
vi.mock("@krypton/db", async (original) => ({
  ...(await original<typeof import("@krypton/db")>()),
  ...db,
}));

import {
  KRYPTON_COMPUTER_PROTECTION_PATH,
  mountKryptonComputerProtectionRoutes,
} from "./krypton-computer-protection.js";

const WEB = "https://app.example.com";

function setup({ signedIn = true, role = "member" } = {}) {
  const member = { findUnique: vi.fn(async () => ({ role })) };
  const app = new Hono();
  mountKryptonComputerProtectionRoutes(app, {
    prisma: { member } as never,
    webOrigin: WEB,
    sessionActor: async () => (signedIn ? ({ userId: "u1", spaceId: "s1" } as never) : null),
  });
  const put = (body: unknown, headers: Record<string, string> = { origin: WEB }) =>
    app.request(KRYPTON_COMPUTER_PROTECTION_PATH, {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { app, put };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.organizationForMember.mockResolvedValue({ organizationId: "org1", isOwner: true });
  db.kryptonComputerProtection.mockResolvedValue(false);
  db.kryptonSaveComputerProtection.mockResolvedValue(undefined);
});

describe("GET computer protection", () => {
  it("answers off by default with the owner able to change it", async () => {
    const res = await setup().app.request(KRYPTON_COMPUTER_PROTECTION_PATH);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: false, canManage: true });
  });

  it("lets any member read it, read-only", async () => {
    db.organizationForMember.mockResolvedValue({ organizationId: "org1", isOwner: false });
    const res = await setup().app.request(KRYPTON_COMPUTER_PROTECTION_PATH);
    expect(await res.json()).toEqual({ enabled: false, canManage: false });
  });

  it("needs a session", async () => {
    const res = await setup({ signedIn: false }).app.request(KRYPTON_COMPUTER_PROTECTION_PATH);
    expect(res.status).toBe(401);
  });

  it("answers 404 for someone in no account", async () => {
    db.organizationForMember.mockResolvedValue(null);
    const res = await setup().app.request(KRYPTON_COMPUTER_PROTECTION_PATH);
    expect(res.status).toBe(404);
  });
});

describe("PUT computer protection", () => {
  it("saves the owner's choice", async () => {
    db.kryptonComputerProtection.mockResolvedValue(true);
    const res = await setup().put({ enabled: true });
    expect(res.status).toBe(200);
    expect(db.kryptonSaveComputerProtection).toHaveBeenCalledWith(expect.anything(), {
      organizationId: "org1",
      enabled: true,
      userId: "u1",
    });
    expect(await res.json()).toEqual({ enabled: true, canManage: true });
  });

  it("lets an admin change it", async () => {
    db.organizationForMember.mockResolvedValue({ organizationId: "org1", isOwner: false });
    const res = await setup({ role: "admin" }).put({ enabled: true });
    expect(res.status).toBe(200);
    expect(db.kryptonSaveComputerProtection).toHaveBeenCalled();
  });

  it("refuses a plain member", async () => {
    db.organizationForMember.mockResolvedValue({ organizationId: "org1", isOwner: false });
    const res = await setup().put({ enabled: true });
    expect(res.status).toBe(403);
    expect(db.kryptonSaveComputerProtection).not.toHaveBeenCalled();
  });

  it("validates the body", async () => {
    const { put } = setup();
    for (const body of [{}, { enabled: "yes" }, { enabled: true, extra: 1 }, null]) {
      expect((await put(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(db.kryptonSaveComputerProtection).not.toHaveBeenCalled();
  });

  it("refuses another site, and allows the app's bearer token", async () => {
    const { put } = setup();
    expect((await put({ enabled: true }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await put({ enabled: true }, { authorization: "Bearer t" })).status).toBe(200);
  });

  it("limits each user to 20 changes a minute", async () => {
    const { put } = setup();
    for (let i = 0; i < 20; i += 1) expect((await put({ enabled: true })).status).toBe(200);
    expect((await put({ enabled: true })).status).toBe(429);
    expect(db.kryptonSaveComputerProtection).toHaveBeenCalledTimes(20);
  });

  it("answers 503 when saving fails", async () => {
    db.kryptonSaveComputerProtection.mockRejectedValue(new Error("db down"));
    expect((await setup().put({ enabled: false })).status).toBe(503);
  });
});
