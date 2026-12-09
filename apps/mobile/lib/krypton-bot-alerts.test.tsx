// Krypton fork, November 2026: Settings, account-wide bot alerts on mobile: both switches read the
// account, save at once, and roll back with an alert line when the save fails.
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileMe } from "./api/mobile-types";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({
  Text: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => (
    <span role={accessibilityRole}>{children}</span>
  ),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children, label }: { children?: ReactNode; label?: string }) => (
    <section aria-label={label}>{children}</section>
  ),
  SettingsSwitch: ({
    label,
    detail,
    value,
    onChange,
  }: {
    label: string;
    detail?: string;
    value: boolean;
    onChange: (value: boolean) => void;
  }) => (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-description={detail}
      aria-checked={value}
      onClick={() => onChange(!value)}
    />
  ),
}));
vi.mock("./api/api", () => ({ rpc }));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));

const { KryptonBotAlerts } = await import("../components/krypton-bot-alerts");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  rpc.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Screen({ initial }: { initial: MobileMe | null }) {
  const [me, setMe] = useState(initial);
  return <KryptonBotAlerts me={me} onMe={setMe} />;
}

async function mount(me: Partial<MobileMe> | null) {
  await act(async () => root.render(<Screen initial={me as MobileMe | null} />));
}

const toggle = (label: string) =>
  host.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`)!;

describe("KryptonBotAlerts", () => {
  it("shows nothing until the account loads", async () => {
    await mount(null);
    expect(host.textContent).toBe("");
  });

  it("shows both switches from the account, older servers as on", async () => {
    await mount({ notifyBotReplies: false });
    expect(toggle("Every bot reply").getAttribute("aria-checked")).toBe("false");
    expect(toggle("When a bot needs me").getAttribute("aria-checked")).toBe("true");
  });

  it("saves one switch at once", async () => {
    rpc.mockResolvedValue({ notifyBotReplies: true, notifyBotNeeds: false });
    await mount({ notifyBotReplies: true, notifyBotNeeds: true });
    await act(async () => toggle("When a bot needs me").click());
    expect(rpc).toHaveBeenCalledWith("preferences/update", { notifyBotNeeds: false });
    expect(toggle("When a bot needs me").getAttribute("aria-checked")).toBe("false");
  });

  it("rolls back and says so when the save fails", async () => {
    rpc.mockRejectedValue(new Error("offline"));
    await mount({ notifyBotReplies: true, notifyBotNeeds: true });
    await act(async () => toggle("Every bot reply").click());
    expect(toggle("Every bot reply").getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not save. Try again.");
  });
});
