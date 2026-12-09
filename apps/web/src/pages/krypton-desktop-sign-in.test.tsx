// Added for the Krypton fork, November 2026: the system-browser page of the desktop Google / Apple
// sign-in only accepts a loopback callback and well-formed PKCE values.
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { desktopRedirectValid } from "../lib/krypton-social-sign-in";
import { readDesktopAttempt } from "./krypton-desktop-sign-in";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@lingui/core/macro", () => ({ t: (strings: TemplateStringsArray) => strings.join("") }));

const token = "a".repeat(43);

describe("desktop sign-in page", () => {
  it.each([
    ["http://127.0.0.1:51234/callback", true],
    ["http://localhost:51234/callback", true],
    ["https://127.0.0.1:51234/callback", false],
    ["http://evil.example:51234/callback", false],
    ["http://127.0.0.1:80/callback", false],
    ["http://127.0.0.1:51234/other", false],
    ["http://127.0.0.1:51234/callback?x=1", false],
    ["http://user:pw@127.0.0.1:51234/callback", false],
    ["not a url", false],
  ])("loopback redirect %s is %s", (value, valid) => {
    expect(desktopRedirectValid(value)).toBe(valid);
  });

  it("reads a valid attempt and refuses anything else", () => {
    const search = (values: Record<string, string>) => new URLSearchParams(values);
    const good = {
      provider: "google",
      redirect_uri: "http://127.0.0.1:51234/callback",
      state: token,
      challenge: token,
    };
    expect(readDesktopAttempt(search(good))).toEqual({
      provider: "google",
      redirectUri: good.redirect_uri,
      state: token,
      challenge: token,
    });
    expect(readDesktopAttempt(search({ ...good, provider: "github" }))).toBeNull();
    expect(readDesktopAttempt(search({ ...good, state: "short" }))).toBeNull();
    expect(readDesktopAttempt(search({ ...good, challenge: "" }))).toBeNull();
    expect(
      readDesktopAttempt(search({ ...good, redirect_uri: "https://evil.example/callback" })),
    ).toBeNull();
  });
});
