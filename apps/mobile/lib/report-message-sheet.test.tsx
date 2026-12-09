// Krypton fork, October 2026: reporting a bot reply from the store app (store review).
// @vitest-environment jsdom
import { tokensForAppearance } from "@krypton/ui-tokens";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ rpc: vi.fn(), alert: vi.fn() }));
vi.mock("react-native", () => {
  const Box = ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  );
  return {
    Platform: { OS: "ios" },
    Alert: { alert: calls.alert },
    Modal: Box,
    ScrollView: Box,
    View: Box,
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    Pressable: ({
      children,
      onPress,
      testID,
      accessibilityState,
    }: {
      children?: ReactNode;
      onPress: () => void;
      testID?: string;
      accessibilityState?: { checked?: boolean };
    }) => (
      // biome-ignore lint/a11y/useSemanticElements: stands in for a native Pressable radio row.
      <button
        type="button"
        role="radio"
        aria-checked={accessibilityState?.checked}
        data-testid={testID}
        onClick={onPress}
      >
        {children}
      </button>
    ),
    TextInput: ({
      value,
      onChangeText,
      testID,
    }: {
      value: string;
      onChangeText: (text: string) => void;
      testID?: string;
    }) => (
      <textarea data-testid={testID} value={value} onChange={(e) => onChangeText(e.target.value)} />
    ),
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("./api/api", () => ({ rpc: calls.rpc }));
vi.mock("./native/native", () => ({ useMobileTokens: () => tokensForAppearance("light") }));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }), t: (s: string) => s }));
vi.mock("./api/user-error", () => ({ errorText: (_: unknown, fallback: string) => fallback }));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" data-action={label} disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));

const { ReportMessageSheet } = await import("../components/thread/report-message-sheet");

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls.rpc.mockReset();
  calls.alert.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) =>
  host.querySelector<HTMLButtonElement>(`[data-action="${label}"]`)!;
const byTestId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

function typeNote(text: string) {
  const area = byTestId("report-note") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(area, text);
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("ReportMessageSheet", () => {
  it("sends the reason and note for the message, never its text, then thanks the person", async () => {
    calls.rpc.mockResolvedValue({ ok: true });
    const onClose = vi.fn();
    await act(async () =>
      root.render(
        <ReportMessageSheet target={{ messageId: "m1", botId: "b1" }} onClose={onClose} />,
      ),
    );
    expect(button("Send").disabled).toBe(true);
    await act(async () => byTestId("report-reason-harmful").click());
    expect(byTestId("report-reason-harmful").getAttribute("aria-checked")).toBe("true");
    await act(async () => typeNote("  made things up  "));
    await act(async () => button("Send").click());
    expect(calls.rpc).toHaveBeenCalledWith("threads/report", {
      botId: "b1",
      messageId: "m1",
      reason: "harmful",
      note: "made things up",
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(calls.alert).toHaveBeenCalledWith("Thanks for reporting", "We'll review this reply.");
  });

  it("reports in a group chat without a note, and stays open with an error on failure", async () => {
    calls.rpc.mockRejectedValue(new Error("offline"));
    const onClose = vi.fn();
    await act(async () =>
      root.render(
        <ReportMessageSheet target={{ messageId: "m2", groupId: "g1" }} onClose={onClose} />,
      ),
    );
    await act(async () => byTestId("report-reason-other").click());
    await act(async () => button("Send").click());
    expect(calls.rpc).toHaveBeenCalledWith("threads/report", {
      groupId: "g1",
      messageId: "m2",
      reason: "other",
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Could not send your report. Try again.");
  });
});
