// Krypton fork, October 2026: the context ring sits at the chat header's end edge.
// @vitest-environment jsdom
import { createElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", () => ({ Platform: platform, Pressable: () => null, View: () => null }));
vi.mock("expo-router", () => ({}));
vi.mock("./native/native-controls", () => ({ iosAtLeast: () => true }));
vi.mock("./native/native", () => ({ native: {} }));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));

import { threadHeaderRight } from "../components/thread/header/thread-header-right";

const ring = createElement("span", { id: "ring" });
const build = (over: object = {}) =>
  threadHeaderRight({
    inGroup: false,
    readOnly: false,
    color: "#000",
    onGroupSettings: () => undefined,
    onInvite: () => undefined,
    contextRing: ring,
    ...over,
  });
const items = (options: ReturnType<typeof build>) =>
  options.unstable_headerRightItems?.({ tintColor: undefined } as never) ?? [];
const rowChildren = (options: ReturnType<typeof build>) => {
  const row = options.headerRight?.({ tintColor: undefined }) as
    | { props: { children: unknown[] } }
    | undefined;
  if (!row) throw new Error("no headerRight");
  return row.props.children;
};

beforeEach(() => {
  platform.OS = "ios";
});

it("puts the ring after the invite button, at the outermost end, on iOS", () => {
  const list = items(build());
  expect(list.map((item) => item.type)).toEqual(["button", "custom"]);
  expect(list[1]).toMatchObject({ element: ring });
});

it("puts the ring after the group settings button", () => {
  expect(items(build({ inGroup: true })).map((item) => item.type)).toEqual(["button", "custom"]);
});

it("puts the ring last in the header row on Android", () => {
  platform.OS = "android";
  expect(rowChildren(build())[1]).toBe(ring);
});

it("hides the ring in an archived chat, which has no composer", () => {
  expect(items(build({ readOnly: true }))).toEqual([]);
  expect(build({ readOnly: true }).headerRight).toBeUndefined();
});

it("keeps the ring when the account cannot invite", () => {
  expect(items(build({ onInvite: undefined })).map((item) => item.type)).toEqual(["custom"]);
});
