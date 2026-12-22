import { expect, it } from "vitest";
import {
  markAccountCreated,
  newAccountDestination,
  signedInSignUpDestination,
  signInNext,
} from "./sign-in-next.js";

it("returns to integration setup, plugin admin, MCP sign-in and invite links only", () => {
  expect(signInNext("/integrations/setup")).toBe("/integrations/setup");
  expect(signInNext("/account-data/export")).toBe("/account-data/export");
  expect(signInNext("/account-data/import")).toBe("/account-data/import");
  expect(signInNext("/account/api-keys")).toBe("/account/api-keys");
  expect(signInNext("/admin/plugins")).toBe("/admin/plugins");
  expect(signInNext("/admin/templates")).toBe("/admin/templates");
  expect(signInNext("/onboarding/model")).toBe("/onboarding/model");
  expect(signInNext("/onboarding/model/../../app")).toBeNull();
  expect(signInNext("/mcp/oauth/callback?code=c&state=s")).toBe(
    "/mcp/oauth/callback?code=c&state=s",
  );
  expect(signInNext("/invite/abc_DEF-123")).toBe("/invite/abc_DEF-123");
  expect(signInNext("/join/0b8f3c1e-7a2d-4e6b-9c1f-2d3e4f5a6b7c")).toBe(
    "/join/0b8f3c1e-7a2d-4e6b-9c1f-2d3e4f5a6b7c",
  );
  expect(signInNext("/join/abc/../../app")).toBeNull();
  expect(signInNext(null)).toBeNull();
  expect(signInNext("/app")).toBeNull();
  expect(signInNext("https://example.com/invite/abc")).toBeNull();
  expect(signInNext("//example.com/invite/abc")).toBeNull();
  expect(signInNext("/invite/abc/../../app")).toBeNull();
  expect(signInNext("/invite/")).toBeNull();
});

it("starts a new account in onboarding unless it came for an invite, invitation or code", () => {
  expect(newAccountDestination("/invite/abc_DEF-123")).toBe("/invite/abc_DEF-123");
  expect(newAccountDestination("/redeem/SPRING-CODE")).toBe("/redeem/SPRING-CODE");
  expect(newAccountDestination("/redeem")).toBe("/redeem");
  expect(newAccountDestination("/redeem/SPRING-CODE/")).toBe("/redeem/SPRING-CODE/");
  expect(newAccountDestination("/join/abc_DEF-123")).toBe("/join/abc_DEF-123");
  expect(newAccountDestination("/integrations/setup")).toBe("/onboarding");
  expect(newAccountDestination(null)).toBe("/onboarding");
});

it("returns to a Page review or the shared Pages list, including a trailing slash", () => {
  for (const next of ["/review", "/review/", "/review/page-1", "/review/page-1/"])
    expect(signInNext(next)).toBe(next);
  for (const next of ["//review/page-1", "/review//", "/review/../app", "/review/%2fapp"])
    expect(signInNext(next)).toBeNull();
});

it("returns to a page open on its own, in its Space", () => {
  for (const next of [
    "/page/page-1",
    "/page/page-1?space=space_1",
    "/page/page-1/print?space=space_1",
  ])
    expect(signInNext(next)).toBe(next);
  for (const next of ["/page/../app", "/page/page-1?next=//evil.test", "/page/page-1/x"])
    expect(signInNext(next)).toBeNull();
});

it("returns to a team-chat conversation's waiting requests, in its Space", () => {
  expect(signInNext("/app/c/conv-1?space=space_1")).toBe("/app/c/conv-1?space=space_1");
  for (const next of ["/app/c/conv-1?next=//evil.test", "/app/c/../admin"])
    expect(signInNext(next)).toBeNull();
});

it("returns to a bot's chat", () => {
  expect(signInNext("/app/bot_1-A")).toBe("/app/bot_1-A");
  expect(signInNext("/app/bot/../../admin")).toBeNull();
});

it("returns to the admin page after sign-in", () => {
  expect(signInNext("/admin")).toBe("/admin");
});

it("carries a pricing plan through sign-in or new-account onboarding", () => {
  const link = "/app?plans=pro&interval=month";
  expect(signInNext(link)).toBe(link);
  expect(newAccountDestination(link)).toBe("/onboarding?plans=pro&interval=month");
});

// Krypton fork (owner 2026-12-09): someone already signed in who opens /sign-up is not a new account.
it("sends an existing session on /sign-up to the app, and only a just-created account to onboarding", () => {
  const plans = "/app?plans=pro&interval=month";
  expect(signedInSignUpDestination(null)).toBe("/app");
  expect(signedInSignUpDestination(plans)).toBe(plans);
  expect(signedInSignUpDestination("https://evil.example")).toBe("/app");
  markAccountCreated();
  expect(signedInSignUpDestination(plans)).toBe("/onboarding?plans=pro&interval=month");
  // The mark is used once: opening /sign-up again later goes back to the app.
  expect(signedInSignUpDestination(null)).toBe("/app");
  markAccountCreated();
  expect(signedInSignUpDestination(null)).toBe("/onboarding");
});
