// Modified for the Krypton fork, October 2026: Bot Marketplace in the create menu.
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetI18nForTests } from "../i18n/i18n";
import { createMenuActions, isCreateAction } from "./create-chooser";

vi.mock("../appearance/material-icons", () => ({
  materialIcons: { person_add: 101, group: 102, grid_view: 103, store: 104 },
}));

afterEach(() => resetI18nForTests());

describe("create menu", () => {
  it("uses SF Symbols on iOS, in the app language", () => {
    resetI18nForTests("de");
    expect(createMenuActions("ios")).toEqual([
      { id: "bot", title: "Neuer Bot", image: "person.crop.circle.badge.plus" },
      { id: "marketplace", title: "Bot-Marktplatz", image: "storefront" },
      { id: "group", title: "Neuer Gruppenchat", image: "person.2" },
      { id: "space", title: "Neuer privater Space", image: "square.grid.2x2" },
    ]);
  });

  it("uses Material icon assets on Android in the same order", () => {
    expect(createMenuActions("android").map(({ id, image }) => [id, image])).toEqual([
      ["bot", 101],
      ["marketplace", 104],
      ["group", 102],
      ["space", 103],
    ]);
  });

  it.each(["bot", "marketplace", "group", "space"])("accepts %s", (id) => {
    expect(isCreateAction(id)).toBe(true);
  });

  it.each(["", "other", "Bot", "person_add", "constructor"])("rejects %s", (id) => {
    expect(isCreateAction(id)).toBe(false);
  });
});
