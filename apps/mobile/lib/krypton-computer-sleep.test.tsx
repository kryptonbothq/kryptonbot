// Krypton fork, October 2026: the mobile computer preview's sleeping and waking states.
// @vitest-environment jsdom
import type { ComputerStatus } from "@krypton/contracts";
import { tokensForAppearance } from "@krypton/ui-tokens";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const motion = vi.hoisted(() => ({ reduced: false, loops: 0 }));
vi.mock("react-native", () => {
  const Box = ({
    children,
    testID,
    accessibilityValue,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityValue?: { now?: number; max?: number; text?: string };
  }) => (
    <div
      data-testid={testID}
      data-now={accessibilityValue?.now}
      data-max={accessibilityValue?.max}
      data-text={accessibilityValue?.text}
    >
      {children}
    </div>
  );
  class Value {
    constructor(public value: number) {}
  }
  return {
    AccessibilityInfo: { isReduceMotionEnabled: async () => motion.reduced },
    Animated: {
      Value,
      View: Box,
      timing: () => ({}),
      sequence: () => ({}),
      loop: () => ({
        start: () => {
          motion.loops += 1;
        },
        stop: () => undefined,
      }),
    },
    View: Box,
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  };
});
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => <i /> }));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./native/native", () => ({ useMobileTokens: () => tokensForAppearance("light") }));
vi.mock("./i18n/i18n", () => ({
  useI18n: () => ({
    t: (text: string, values?: Record<string, string | number>) =>
      text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? key)),
  }),
}));
const { kryptonSleepView, KRYPTON_WAKE_FLASH_MS } = await import("./krypton-computer-sleep-view");
const { useKryptonComputerSleep } = await import("../components/krypton-computer-sleep-view");

const status = (state: ComputerStatus["state"]) => ({ botId: "b1", state }) as ComputerStatus;

describe("kryptonSleepView", () => {
  it("sleeping when suspended, waking only once a wake is slow, nothing for a first boot", () => {
    const base = { booting: false, wasSuspended: false, slow: false };
    expect(kryptonSleepView({ ...base, state: "suspended" })).toBe("sleeping");
    expect(kryptonSleepView({ ...base, state: "running" })).toBeNull();
    // Wake requested: no flash before the threshold, then "Waking up…".
    expect(kryptonSleepView({ ...base, state: "suspended", booting: true })).toBe("sleeping");
    expect(kryptonSleepView({ ...base, state: "booting", wasSuspended: true, slow: true })).toBe(
      "waking",
    );
    // A first boot keeps upstream's "Booting live desktop".
    expect(kryptonSleepView({ ...base, state: "booting", slow: true })).toBeNull();
  });
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  motion.reduced = false;
  motion.loops = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Preview(props: {
  computer: ComputerStatus;
  booting: boolean;
  open: (options: { takeControl: boolean }) => Promise<void>;
}) {
  return <>{useKryptonComputerSleep(props.computer, props.booting, props.open)}</>;
}

describe("useKryptonComputerSleep", () => {
  it("Sleeping with Wake, then Waking up… only after 300 ms, then the regular preview", async () => {
    const open = vi.fn(async () => undefined);
    await act(async () =>
      root.render(<Preview computer={status("suspended")} booting={false} open={open} />),
    );
    expect(host.querySelector('[data-testid="krypton-computer-sleeping"]')?.textContent).toContain(
      "Sleeping",
    );
    await act(async () => host.querySelector("button")?.click());
    expect(open).toHaveBeenCalledWith({ takeControl: false });

    await act(async () =>
      root.render(<Preview computer={status("booting")} booting open={open} />),
    );
    expect(host.querySelector('[data-testid="krypton-computer-waking"]')).toBeNull();
    await act(async () => vi.advanceTimersByTime(KRYPTON_WAKE_FLASH_MS));
    expect(host.querySelector('[data-testid="krypton-computer-waking"]')?.textContent).toContain(
      "Waking up…",
    );
    expect(motion.loops).toBeGreaterThan(0);

    await act(async () =>
      root.render(<Preview computer={status("running")} booting={false} open={open} />),
    );
    expect(host.textContent).toBe("");
  });

  it("keeps the moon still under Reduce Motion", async () => {
    motion.reduced = true;
    await act(async () =>
      root.render(<Preview computer={status("suspended")} booting={false} open={vi.fn()} />),
    );
    await act(async () =>
      root.render(<Preview computer={status("booting")} booting open={vi.fn()} />),
    );
    await act(async () => vi.advanceTimersByTime(KRYPTON_WAKE_FLASH_MS));
    expect(host.querySelector('[data-testid="krypton-computer-waking"]')).not.toBeNull();
    expect(motion.loops).toBe(0);
  });
});
