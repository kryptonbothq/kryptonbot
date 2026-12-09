// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { TextSize } from "../lib/ui-text-size";
import { TextSizePicker } from "./TextSizePicker";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (strings: TemplateStringsArray) => strings.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

it("offers four sizes, marks the current one and reports a new choice", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onChange = vi.fn();
  function Harness() {
    const [value, setValue] = useState<TextSize>("default");
    return (
      <TextSizePicker
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const item = (size: string) =>
    container.querySelector<HTMLButtonElement>(`[data-testid="ui-text-size-${size}"]`);
  try {
    await act(async () => root.render(<Harness />));

    const group = container.querySelector('[data-testid="ui-text-size-select"]');
    expect(group?.getAttribute("aria-label")).toBe("Text size");
    expect(
      [...(group?.querySelectorAll("button") ?? [])].map((button) => button.textContent),
    ).toEqual(["Small", "Default", "Large", "Larger"]);
    expect(item("default")?.getAttribute("aria-pressed")).toBe("true");

    await act(async () => item("larger")?.click());
    expect(onChange).toHaveBeenLastCalledWith("larger");
    expect(item("larger")?.getAttribute("aria-pressed")).toBe("true");
    expect(item("default")?.getAttribute("aria-pressed")).toBe("false");

    // Pressing the chosen size again keeps it rather than clearing the group.
    await act(async () => item("larger")?.click());
    expect(onChange).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
