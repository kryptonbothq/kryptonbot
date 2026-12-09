import { describe, expect, it } from "vitest";
import { REDACTED_VALUE, redactArgs, redactUrl } from "./redact.js";

describe("redactUrl", () => {
  it("drops the query, fragment and credentials", () => {
    expect(redactUrl("https://user:pw@mcp.example.com/sse?api_key=abc#x")).toBe(
      "https://mcp.example.com/sse",
    );
  });

  it("drops opaque key-shaped path segments but keeps readable ones", () => {
    expect(
      redactUrl("https://mcp.example.com/api/mcp/s/a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6/sse"),
    ).toBe(`https://mcp.example.com/api/mcp/s/${REDACTED_VALUE}/sse`);
    expect(redactUrl("https://mcp.example.com/v1/github-tools")).toBe(
      "https://mcp.example.com/v1/github-tools",
    );
  });

  it("keeps null and strips the query of a non-URL", () => {
    expect(redactUrl(null)).toBeNull();
    expect(redactUrl("not a url?token=1")).toBe("not a url");
  });
});

describe("redactArgs", () => {
  it("redacts the value after a secret flag and secret NAME=value pairs", () => {
    expect(
      redactArgs(["-y", "server", "--token", "plain", "--api-key=xyz", "GITHUB_TOKEN=abc"]),
    ).toEqual([
      "-y",
      "server",
      "--token",
      REDACTED_VALUE,
      `--api-key=${REDACTED_VALUE}`,
      `GITHUB_TOKEN=${REDACTED_VALUE}`,
    ]);
  });

  it("redacts bare keys and URL queries, keeps ordinary arguments", () => {
    expect(
      redactArgs([
        "sk-live-abcdef123456",
        "https://x.example.com/mcp?key=1",
        "/home/me/project",
        "--port",
        "8080",
      ]),
    ).toEqual([REDACTED_VALUE, "https://x.example.com/mcp", "/home/me/project", "--port", "8080"]);
  });
});
