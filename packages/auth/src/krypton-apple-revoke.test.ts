import { generateKeyPairSync } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { describe, expect, it, vi } from "vitest";
import { revokeAppleTokens } from "./krypton-apple-revoke.js";
import type { AppleProviderConfig } from "./social.js";

const secret = "offline-test-secret-with-at-least-32-characters";
const apple: AppleProviderConfig = {
  id: "apple",
  name: "Apple",
  clientId: "test.services.id",
  teamId: "TEAMID0000",
  keyId: "KEYID00000",
  privateKey: generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ format: "pem", type: "pkcs8" })
    .toString(),
};

describe("revokeAppleTokens", () => {
  it("revokes the decrypted stored refresh token with the Services ID", async () => {
    const stored = await symmetricEncrypt({ key: secret, data: "apple-refresh-token" });
    const prisma = {
      account: { findMany: vi.fn(async () => [{ refreshToken: stored, accessToken: null }]) },
    };
    const calls: URLSearchParams[] = [];
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(new URLSearchParams(String(init?.body)));
      return new Response(null, { status: 200 });
    });
    expect(
      await revokeAppleTokens(prisma as never, secret, "user-1", apple, { fetch: fetcher as never }),
    ).toBe(1);
    expect(prisma.account.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", providerId: "apple" } }),
    );
    expect(fetcher).toHaveBeenCalledWith("https://appleid.apple.com/auth/revoke", expect.anything());
    expect(calls[0]?.get("client_id")).toBe("test.services.id");
    expect(calls[0]?.get("client_secret")?.split(".")).toHaveLength(3);
    expect(calls[0]?.get("token")).toBe("apple-refresh-token");
    expect(calls[0]?.get("token_type_hint")).toBe("refresh_token");
  });

  it("reports a network failure and keeps going", async () => {
    const prisma = {
      account: { findMany: vi.fn(async () => [{ refreshToken: "plain", accessToken: null }]) },
    };
    const onError = vi.fn();
    const fetcher = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(
      await revokeAppleTokens(prisma as never, secret, "user-1", apple, {
        fetch: fetcher as never,
        onError,
      }),
    ).toBe(0);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("does nothing without Apple configured", async () => {
    const prisma = { account: { findMany: vi.fn() } };
    expect(await revokeAppleTokens(prisma as never, secret, "user-1", undefined)).toBe(0);
    expect(prisma.account.findMany).not.toHaveBeenCalled();
  });
});
