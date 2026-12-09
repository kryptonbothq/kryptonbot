// Krypton, 2026-11-12: the mobile "Protect the computer's browser and screen" setting.
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  replies: [] as Array<{ status: number; body: unknown }>,
  calls: [] as Array<{ url: string; init: RequestInit }>,
}));
vi.mock("./api/api", () => ({
  authHeaders: async () => ({ authorization: "Bearer token" }),
  currentApiBase: () => "https://example.com",
  fetchMobileJson: async (url: string, init: RequestInit) => {
    api.calls.push({ url, init });
    const reply = api.replies.shift() ?? { status: 200, body: {} };
    return { response: new Response(null, { status: reply.status }), body: reply.body };
  },
}));

import {
  KryptonComputerProtectionError,
  kryptonComputerProtectionDetail,
  loadKryptonComputerProtection,
  saveKryptonComputerProtection,
} from "./krypton-computer-protection";

const t = (message: string) => message;

beforeEach(() => {
  api.replies = [];
  api.calls = [];
});

describe("computer protection requests", () => {
  it("loads and saves on the shared route with the bearer token", async () => {
    api.replies.push(
      { status: 200, body: { enabled: false, canManage: true } },
      { status: 200, body: { enabled: true, canManage: true } },
    );
    expect(await loadKryptonComputerProtection()).toEqual({ enabled: false, canManage: true });
    expect(await saveKryptonComputerProtection(true)).toEqual({ enabled: true, canManage: true });
    expect(api.calls.map((call) => [call.url, call.init.method, call.init.body])).toEqual([
      ["https://example.com/api/v1/krypton/computer-protection", "GET", undefined],
      ["https://example.com/api/v1/krypton/computer-protection", "PUT", '{"enabled":true}'],
    ]);
    expect(api.calls[1]?.init.headers).toMatchObject({ authorization: "Bearer token" });
  });

  it("throws the status when the server refuses", async () => {
    api.replies.push({ status: 403, body: { error: "no" } });
    const failed = await saveKryptonComputerProtection(true).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(KryptonComputerProtectionError);
    expect((failed as KryptonComputerProtectionError).status).toBe(403);
  });
});

describe("kryptonComputerProtectionDetail", () => {
  it("explains the switch, and who can change it", () => {
    const owner = kryptonComputerProtectionDetail({ enabled: false, canManage: true }, t);
    expect(owner).toContain("Off lets bots clean up stuck programs themselves.");
    expect(owner).not.toContain("Only the account owner");
    expect(kryptonComputerProtectionDetail({ enabled: true, canManage: false }, t)).toContain(
      "Only the account owner or an admin can change this.",
    );
  });
});
