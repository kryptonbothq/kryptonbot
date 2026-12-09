// Krypton fork, November 2026: the HTTPS return of a mobile sign-in, when no app caught it.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { mountKryptonAppReturn } from "./krypton-app-return.js";

describe("app-return for mobile sign-ins", () => {
  const app = new Hono();
  mountKryptonAppReturn(app);

  it("closes a catalog connect with a plain app link and carries nothing the vendor sent", async () => {
    const response = await app.request(
      "/api/v1/krypton/app-return/integrations?status=success&connectedAccountId=x&next=https://evil.test",
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("krypton://integrations?connected=1");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    "ads=google&state=m.abcdefghijklmnop&relay=SEALED",
    "mcp_code=CODE123&mcp_state=m.00000000-0000-0000-0000-000000000000",
    "mcp_error=cancelled&mcp_state=m.x",
  ])("never hands a sign-in answer on to the app scheme (%s)", async (query) => {
    const response = await app.request(`/api/v1/krypton/app-return/integrations?${query}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    const html = await response.text();
    expect(html).not.toContain("krypton://");
    expect(html).not.toMatch(/SEALED|CODE123|m\.abcdefghijklmnop/);
    expect(html).toContain('href="/integrations"');
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
