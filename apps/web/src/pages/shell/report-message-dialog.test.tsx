// Krypton fork, October 2026: reporting a bot reply on the web (store review).
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn() }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
    i18n: { locale: "en", _: (value: string) => value },
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@krypton/ui-web", async (original) => ({
  ...(await original<typeof import("@krypton/ui-web")>()),
  toast,
}));
vi.mock("../../lib/query/rpc", () => ({ rpc: { threads: { report: vi.fn() } } }));

const { ReportMessageDialog } = await import("./report-message-dialog");

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  toast.success.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const q = <T extends HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`)!;

function typeNote(text: string) {
  const area = q<HTMLTextAreaElement>("report-note");
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("ReportMessageDialog", () => {
  it("sends reason and note for the message in this chat, then thanks and closes", async () => {
    const report = vi.fn(async () => ({ ok: true }));
    const onOpenChange = vi.fn();
    await act(async () =>
      root.render(
        <ReportMessageDialog
          messageId="m1"
          target={{ botId: "b1" }}
          open
          onOpenChange={onOpenChange}
          report={report}
        />,
      ),
    );
    expect(q<HTMLButtonElement>("report-send").disabled).toBe(true);
    await act(async () => q("report-reason-inaccurate").click());
    await act(async () => typeNote("  wrong date  "));
    await act(async () => q<HTMLButtonElement>("report-send").click());
    expect(report).toHaveBeenCalledWith({
      botId: "b1",
      messageId: "m1",
      reason: "inaccurate",
      note: "wrong date",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(toast.success).toHaveBeenCalledWith("Thanks for reporting. We'll review this reply.");
  });

  it("stays open with an error when the report fails", async () => {
    const report = vi.fn(async () => {
      throw new Error("offline");
    });
    const onOpenChange = vi.fn();
    await act(async () =>
      root.render(
        <ReportMessageDialog
          messageId="m2"
          target={{ groupId: "g1" }}
          open
          onOpenChange={onOpenChange}
          report={report}
        />,
      ),
    );
    await act(async () => q("report-reason-harmful").click());
    await act(async () => q<HTMLButtonElement>("report-send").click());
    expect(report).toHaveBeenCalledWith({ groupId: "g1", messageId: "m2", reason: "harmful" });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  });
});
