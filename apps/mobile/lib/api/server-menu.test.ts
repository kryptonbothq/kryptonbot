// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
import { describe, expect, it } from "vitest";
import { defaultApiBase, displaySavedServer } from "./endpoint";
import type { SavedServer } from "./saved-servers";
import {
  accountTitle,
  accountToDropForNew,
  inboxAccountTitle,
  otherAccounts,
  serverMenuActions,
  serverMenuEntries,
  serverMenuTarget,
  showsServerRow,
} from "./server-menu";
import type { ParkedAccount } from "./server-sessions";

describe("server menu", () => {
  const titles = { addServer: "Add server…" };
  const saved: SavedServer[] = [
    { apiBase: "https://krypton.example.com", headers: {} },
    { apiBase: "https://other.example.net", headers: { "x-a": "1" } },
  ];

  it("puts the current server first and lists the rest once", () => {
    expect(serverMenuEntries("https://other.example.net", saved).map((s) => s.apiBase)).toEqual([
      "https://other.example.net",
      "https://krypton.example.com",
      defaultApiBase(),
    ]);
  });

  it("lists a current server that is not saved yet", () => {
    const entries = serverMenuEntries("https://new.example.org", saved, { "x-b": "2" });
    expect(entries[0]).toEqual({ apiBase: "https://new.example.org", headers: { "x-b": "2" } });
    expect(entries).toHaveLength(4);
  });

  it("hides the server row on the default server when no other server is saved", () => {
    const current = defaultApiBase();
    expect(showsServerRow(current, serverMenuEntries(current, []))).toBe(false);
    expect(showsServerRow(current, serverMenuEntries(current, saved))).toBe(true);
    expect(showsServerRow("https://krypton.example.com", [])).toBe(true);
  });

  it("checks the current server and ends with Add server", () => {
    const entries = serverMenuEntries("https://krypton.example.com", saved);
    const actions = serverMenuActions("https://krypton.example.com", entries, titles);
    expect(actions[0]?.subactions?.map((a) => [a.title, a.state])).toEqual([
      ["krypton.example.com", "on"],
      ["other.example.net", "off"],
      [displaySavedServer(defaultApiBase()), "off"],
    ]);
    expect(actions.slice(1)).toMatchObject([{ id: "add-server", title: "Add server…" }]);
  });

  const me = { userId: "u1", email: "me@example.com" };
  const parked: ParkedAccount[] = [
    { apiBase: defaultApiBase(), userId: "u2", email: "work@example.com", headers: {}, leftAt: 2 },
    {
      apiBase: "https://krypton.example.com",
      userId: "u3",
      email: "home@example.com",
      headers: {},
      leftAt: 1,
    },
  ];

  it("names an account by its server only when not the default", () => {
    expect(parked.map(accountTitle)).toEqual([
      "work@example.com",
      "home@example.com on krypton.example.com",
    ]);
  });

  it("does not count a parked copy of the account in use as another account", () => {
    const stale = { ...me, apiBase: defaultApiBase(), headers: {}, leftAt: 3 };
    expect(otherAccounts(defaultApiBase(), me, [stale, ...parked])).toEqual(parked);
  });

  it("signs out of the account used longest ago only once the device is full", () => {
    const many = Array.from({ length: 9 }, (_, index) => ({
      apiBase: defaultApiBase(),
      userId: `u${index}`,
      email: `${index}@example.com`,
      headers: {},
      leftAt: 9 - index,
    }));
    expect(accountToDropForNew(many.slice(0, 8))).toBeUndefined();
    expect(accountToDropForNew(many)).toBe(many[8]);
  });

  it("resolves the default server as a switch target without stored headers", () => {
    expect(serverMenuTarget(defaultApiBase(), saved)).toEqual({
      apiBase: defaultApiBase(),
      headers: {},
    });
  });
});

it("only adds email to inbox headings for accounts sharing a server", () => {
  const cloud = { apiBase: defaultApiBase(), email: "one@example.org" };
  const self = { apiBase: "https://chat.example.org:8443", email: cloud.email };
  const accounts = [cloud, self];
  expect(accounts.map((account) => inboxAccountTitle(account, accounts))).toEqual([
    { server: "Krypton" },
    { server: "chat.example.org:8443" },
  ]);
  accounts.push({ ...cloud, email: "two@example.org" });
  expect(accounts.map((account) => inboxAccountTitle(account, accounts))).toEqual([
    { server: "Krypton", email: cloud.email },
    { server: "chat.example.org:8443" },
    { server: "Krypton", email: "two@example.org" },
  ]);
});
