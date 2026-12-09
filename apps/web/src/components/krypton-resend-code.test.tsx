// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KryptonResendCode, RESEND_WAIT_SECONDS } from "./krypton-resend-code";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@krypton/ui-web", () => ({
  Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
    <button {...props} />
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const button = () => container.querySelector("button")!;

it("waits a minute, resends, then waits again", async () => {
  const onResend = vi.fn().mockResolvedValue(true);
  act(() => root.render(<KryptonResendCode disabled={false} onResend={onResend} />));
  expect(button().disabled).toBe(true);
  expect(button().textContent).toContain(String(RESEND_WAIT_SECONDS));

  act(() => vi.advanceTimersByTime(RESEND_WAIT_SECONDS * 1000));
  expect(button().disabled).toBe(false);
  expect(button().textContent).toBe("Resend code");

  await act(async () => button().click());
  expect(onResend).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("New code sent");
  expect(button().disabled).toBe(true);
});

it("stays available when the resend fails", async () => {
  const onResend = vi.fn().mockResolvedValue(false);
  act(() => root.render(<KryptonResendCode disabled={false} onResend={onResend} />));
  act(() => vi.advanceTimersByTime(RESEND_WAIT_SECONDS * 1000));
  await act(async () => button().click());
  expect(container.textContent).not.toContain("New code sent");
  expect(button().disabled).toBe(false);
});
