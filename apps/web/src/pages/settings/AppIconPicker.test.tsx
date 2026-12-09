// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { KryptonDesktop } from "../../lib/platform/desktop";
import { createQueryRoot } from "../../lib/query/query-root.test-support";

vi.mock("@krypton/ui-web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@krypton/ui-web")>()),
}));
vi.mock("@krypton/i18n/app-icon", () => ({ appIconLabel: (icon: string) => icon }));
vi.mock("../../lib/query/rpc", () => ({
  rpc: {},
  rpcForSpace: () => ({}),
  createSpaceRpc: () => ({}),
  selectedSpaceId: () => null,
}));

import { AppIconPicker } from "./AppIconPicker";

let root: ReturnType<typeof createQueryRoot>;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createQueryRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete window.kryptonDesktop;
  vi.unstubAllGlobals();
});

it("shows no picker while the app ships a single icon", async () => {
  const get = vi.fn(async () => "default");
  window.kryptonDesktop = {
    appIcon: { get, set: vi.fn(async () => true) },
  } as unknown as KryptonDesktop;
  await act(async () => root.render(<AppIconPicker />));

  expect(container.querySelector("[data-testid=app-icon-select]")).toBeNull();
  expect(get).not.toHaveBeenCalled();
});
