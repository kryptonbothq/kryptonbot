// @vitest-environment jsdom
// Krypton fork, November 2026 (owner): after "Create space" the space exists, so the item step's
// Cancel deletes that space again, and only that one.

import type { AccountItem } from "@krypton/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return {
    useLingui: () => ({ t }),
    Trans: ({ children }: { children: ReactNode }) => children,
    Plural: () => null,
  };
});

const { NewSpaceDialog } = await import("./create-delete-dialogs");

const item = {
  kind: "skill",
  id: "skill-1",
  name: "Brand voice",
  availability: { allSpaces: true },
} as unknown as AccountItem;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((node) => node.textContent === label);
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));

async function openItemStep(onRemove: (spaceId: string) => Promise<void>) {
  const props = {
    onCancel: vi.fn(),
    onCreate: vi.fn(async () => "space-new"),
    loadItems: vi.fn(async () => [item]),
    chooseItems: vi.fn(async () => undefined),
    onDone: vi.fn(),
    onRemove: vi.fn(onRemove),
  };
  // The dialog saves through the shared useSave hook, which needs a query client.
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <NewSpaceDialog {...props} />
      </QueryClientProvider>,
    ),
  );
  const input = document.querySelector("input") as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, "Support");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Create space")?.click());
  await flush();
  expect(document.querySelector('[data-testid="new-space-items"]')).not.toBeNull();
  return props;
}

describe("NewSpaceDialog item step", () => {
  it("Cancel removes the space it just created, then closes", async () => {
    const props = await openItemStep(async () => undefined);
    await act(async () => button("Cancel")?.click());
    await flush();
    expect(props.onRemove).toHaveBeenCalledExactlyOnceWith("space-new", expect.anything());
    expect(props.onCancel).toHaveBeenCalledOnce();
    expect(props.onDone).not.toHaveBeenCalled();
    expect(props.chooseItems).not.toHaveBeenCalled();
  });

  it("shows Removing… while busy and keeps the dialog with an error when removing fails", async () => {
    let fail: (reason: Error) => void = () => undefined;
    const props = await openItemStep(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    );
    await act(async () => button("Cancel")?.click());
    expect(button("Removing…")?.disabled).toBe(true);
    expect(button("Continue")?.disabled).toBe(true);
    await act(async () => fail(new Error("offline")));
    await flush();
    expect(props.onCancel).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "Couldn't remove the space. It's still in your list.",
    );
    // The space stays: the user can try again or go on with Continue.
    expect(button("Try removing again")?.disabled).toBe(false);
    await act(async () => button("Continue")?.click());
    await flush();
    expect(props.chooseItems).toHaveBeenCalledWith("space-new", [item], expect.anything());
    expect(props.onDone).toHaveBeenCalledWith("space-new");
  });

  it("Continue is unchanged: saves the chosen items and opens the space", async () => {
    const props = await openItemStep(async () => undefined);
    await act(async () => button("Continue")?.click());
    await flush();
    expect(props.chooseItems).toHaveBeenCalledWith("space-new", [item], expect.anything());
    expect(props.onDone).toHaveBeenCalledWith("space-new");
    expect(props.onRemove).not.toHaveBeenCalled();
  });

  it("Escape on the item step removes the created space too", async () => {
    const props = await openItemStep(async () => undefined);
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await flush();
    expect(props.onRemove).toHaveBeenCalledExactlyOnceWith("space-new", expect.anything());
    expect(props.onCancel).toHaveBeenCalledOnce();
  });
});
