// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MOBILE_MCP_OAUTH_CALLBACK_URL,
  MOBILE_MEETING_CALENDAR_CALLBACK_URL,
} from "@krypton/contracts";
import { describe, expect, it, vi } from "vitest";
import { redirectSystemPath } from "../../app/+native-intent";
import { receiveIncomingShare } from "../composer/incoming-share";
import {
  closeSettingsSheet,
  isSettingsLink,
  registerSettingsSheet,
  settingsSheetCloser,
} from "./settings-sheet";

vi.mock("../composer/incoming-share", () => ({ receiveIncomingShare: vi.fn() }));

const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("settings sheet", () => {
  it("does nothing while no sheet is open", () => {
    expect(() => closeSettingsSheet()).not.toThrow();
  });

  it("closes the open sheet, and stops once it unregisters", () => {
    const close = vi.fn();
    const unregister = registerSettingsSheet(close);
    closeSettingsSheet();
    unregister();
    closeSettingsSheet();

    expect(close).toHaveBeenCalledTimes(1);
  });

  it("keeps a newer sheet registered when an older one unregisters late", () => {
    const older = vi.fn();
    const newer = vi.fn();
    const unregisterOlder = registerSettingsSheet(older);
    const unregisterNewer = registerSettingsSheet(newer);
    unregisterOlder();
    closeSettingsSheet();
    unregisterNewer();

    expect(older).not.toHaveBeenCalled();
    expect(newer).toHaveBeenCalledTimes(1);
  });

  it("goes back to the screen under the sheet", () => {
    const sheet = { canGoBack: () => true, goBack: vi.fn(), dispatch: vi.fn() };
    settingsSheetCloser(sheet)();

    expect(sheet.goBack).toHaveBeenCalledTimes(1);
    expect(sheet.dispatch).not.toHaveBeenCalled();
  });

  it("gives way to Home as the app's first screen", () => {
    const sheet = { canGoBack: () => false, goBack: vi.fn(), dispatch: vi.fn() };
    settingsSheetCloser(sheet)();

    expect(sheet.goBack).not.toHaveBeenCalled();
    expect(sheet.dispatch).toHaveBeenCalledWith({ type: "REPLACE", payload: { name: "index" } });
  });
});

describe("settings links", () => {
  it.each([true, false])("opens the share target for cold/warm arrivals (%s)", (initial) => {
    expect(redirectSystemPath({ path: "krypton://expo-sharing", initial })).toBe("/share");
  });
  it.each([MOBILE_MCP_OAUTH_CALLBACK_URL, MOBILE_MEETING_CALENDAR_CALLBACK_URL])(
    "keeps the current screen when a browser sign-in returns to %s",
    (callback) => {
      const close = vi.fn();
      const unregister = registerSettingsSheet(close);

      expect(
        redirectSystemPath({ path: `${callback}?code=c&state=mobile-1`, initial: false }),
      ).toBe("");
      expect(close).not.toHaveBeenCalled();
      unregister();
    },
  );
  it("still clears old shares when an MCP sign-in link starts the app", () => {
    redirectSystemPath({ path: "krypton://mcp-oauth?code=c&state=mobile-1", initial: true });

    expect(receiveIncomingShare).toHaveBeenCalledWith(false, true);
  });
  it("knows every public page in the settings group", () => {
    const pages = readdirSync(resolve(mobileRoot, "app/(settings)"))
      .filter((file) => !["_layout.tsx", "model-picker.tsx", "model-connection.tsx"].includes(file))
      .map((file) => file.replace(/\.tsx$/, ""));

    for (const page of pages) expect(isSettingsLink(`/${page}`), page).toBe(true);
  });

  it("reads the page from any link form", () => {
    expect(isSettingsLink("krypton:///models")).toBe(true);
    // Picker sessions only exist after an in-sheet push, never from a link.
    expect(isSettingsLink("krypton:///model-picker")).toBe(false);
    expect(isSettingsLink("krypton:///model-connection")).toBe(false);
    expect(isSettingsLink("krypton://voice")).toBe(true);
    expect(isSettingsLink("krypton:///account?focus=usage")).toBe(true);
    expect(isSettingsLink("krypton://integrations/")).toBe(true);
    expect(isSettingsLink("/change-password")).toBe(true);
    expect(isSettingsLink("krypton:///thread?botId=bot-1")).toBe(false);
    expect(isSettingsLink("krypton://group-thread?groupId=group-1")).toBe(false);
    expect(isSettingsLink("/new")).toBe(false);
    expect(isSettingsLink("/artifacts")).toBe(false);
    expect(isSettingsLink("krypton:///artifacts")).toBe(false);
    expect(isSettingsLink("krypton://")).toBe(false);
    expect(isSettingsLink("krypton:///accounts")).toBe(false);
  });

  it("closes the sheet before a link to another screen, and keeps settings links in it", () => {
    const close = vi.fn();
    const unregister = registerSettingsSheet(close);

    expect(redirectSystemPath({ path: "krypton:///voice", initial: false })).toBe(
      "krypton:///voice",
    );
    expect(redirectSystemPath({ path: "krypton:///account?focus=usage", initial: false })).toBe(
      "krypton:///account?focus=usage",
    );
    expect(close).not.toHaveBeenCalled();

    expect(redirectSystemPath({ path: "krypton:///thread?botId=bot-1", initial: false })).toBe(
      "krypton:///thread?botId=bot-1",
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(redirectSystemPath({ path: "krypton://expo-sharing", initial: true })).toBe("/share");
    expect(close).toHaveBeenCalledTimes(2);
    expect(redirectSystemPath({ path: "krypton:///artifacts", initial: false })).toBe(
      "krypton:///artifacts",
    );
    expect(close).toHaveBeenCalledTimes(3);
    unregister();
  });

  // Krypton fork, November 2026: Android hands an integration sign-in's return to the router too.
  it("never navigates on a sign-in's return link, and opens Integrations plain after a cold start", () => {
    const close = vi.fn();
    const unregister = registerSettingsSheet(close);
    for (const path of [
      "krypton://integrations?ads=meta&state=m.x&relay=r",
      "krypton://integrations?github_code=c&github_state=s",
      "krypton://integrations?mcp_code=c&mcp_state=m.y",
      "krypton://integrations?connected=1",
      "krypton:///integrations?result=cancelled",
      "/integrations?mcp_error=cancelled",
      "https://krypton.bot/api/v1/krypton/app-return/integrations?mcp_code=c&mcp_state=m.y",
      "https://krypton.bot/api/v1/krypton/app-return/integrations",
    ]) {
      expect(redirectSystemPath({ path, initial: false }), path).toBeNull();
      expect(redirectSystemPath({ path, initial: true }), path).toBe("/integrations");
    }
    expect(close).not.toHaveBeenCalled();
    // A plain link to Integrations, or any other screen with those words, still opens as before.
    expect(redirectSystemPath({ path: "krypton:///integrations", initial: false })).toBe(
      "krypton:///integrations",
    );
    expect(redirectSystemPath({ path: "krypton:///thread?state=x", initial: false })).toBe(
      "krypton:///thread?state=x",
    );
    unregister();
  });
});

it("keeps Settings return markers out of incoming links", () => {
  expect(
    redirectSystemPath({
      path: "krypton:///space-members?spaceId=space-1&fromSettings=%2Fspaces#members",
      initial: false,
    }),
  ).toBe("krypton:///space-members?spaceId=space-1#members");
});
