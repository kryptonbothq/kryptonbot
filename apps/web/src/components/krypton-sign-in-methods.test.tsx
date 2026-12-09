// Added for the Krypton fork, November 2026: linked Google / Apple rows with Unlink.
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authClient } from "../lib/auth/auth";
import { KryptonLinkedSignIns } from "./krypton-sign-in-methods";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@krypton/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
}));
vi.mock("./settings/SettingsRows", () => ({
  SettingsRow: ({ label, control }: { label: ReactNode; control: ReactNode }) => (
    <div>
      {label}
      {control}
    </div>
  ),
}));
vi.mock("../lib/auth/auth", () => ({
  authClient: { unlinkAccount: vi.fn(), listAccounts: vi.fn() },
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function render(accounts: { id: string; providerId: string }[]) {
  vi.mocked(authClient.listAccounts).mockResolvedValue({ data: accounts, error: null } as never);
  await act(async () => root.render(<KryptonLinkedSignIns />));
}

it("lists only linked Google / Apple accounts and unlinks one", async () => {
  vi.mocked(authClient.unlinkAccount).mockResolvedValue({ data: null, error: null } as never);
  await render([
    { id: "a1", providerId: "credential" },
    { id: "a2", providerId: "google" },
  ]);
  expect(host.textContent).toContain("Google");
  expect(host.textContent).not.toContain("Apple");
  const button = host.querySelector("button")!;
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(authClient.unlinkAccount).toHaveBeenCalledWith({ accountId: "a2" });
});

it("keeps the last way to sign in", async () => {
  await render([{ id: "a2", providerId: "apple" }]);
  expect(host.textContent).toContain("Apple");
  expect(host.querySelector("button")!.disabled).toBe(true);
});
