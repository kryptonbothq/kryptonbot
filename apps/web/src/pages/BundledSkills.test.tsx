// Krypton fork, October 2026: the skill catalog tab attaches bundled skills per bot.
// @vitest-environment jsdom

import type { BundledSkill } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const bundled = vi.hoisted(() => ({ list: vi.fn(), attach: vi.fn(), detach: vi.fn() }));
vi.mock("../lib/query/rpc", () => ({ rpc: { agentSkills: { bundled } } }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray) => parts.join("");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@krypton/ui-web", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
  Switch: ({
    checked,
    disabled,
    onCheckedChange,
    "aria-labelledby": labelledBy,
  }: {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (checked: boolean) => void;
    "aria-labelledby"?: string;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
    />
  ),
}));

import { BundledSkills } from "./BundledSkills";

const skill = (slug: string, category: string, botIds: string[] = []): BundledSkill => ({
  slug,
  name: slug,
  description: `About ${slug}`,
  category,
  license: "MIT",
  sourceRepo: "owner/repo",
  hasSupportFiles: false,
  botIds,
});

async function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<BundledSkills botId="bot-1" />));
  const toggle = (slug: string) => {
    const found = [...container.querySelectorAll<HTMLButtonElement>("[role=switch]")].find(
      (entry) =>
        document.getElementById(entry.getAttribute("aria-labelledby") ?? "")?.textContent === slug,
    );
    if (!found) throw new Error(`Missing switch: ${slug}`);
    return found;
  };
  return { container, root, toggle };
}

it("groups skills by category and shows which are on for this bot", async () => {
  bundled.list.mockResolvedValueOnce([
    skill("writing-plans", "process"),
    skill("frontend-design", "design", ["bot-1"]),
    skill("ui-ux-pro-max", "design", ["bot-2"]),
  ]);
  const { container, root, toggle } = await mount();

  expect(container.textContent).toMatch(/Design.*frontend-design.*ui-ux-pro-max.*Process/s);
  expect(toggle("frontend-design").getAttribute("aria-checked")).toBe("true");
  expect(toggle("ui-ux-pro-max").getAttribute("aria-checked")).toBe("false");
  act(() => root.unmount());
});

it("attaches and detaches for this bot only", async () => {
  bundled.list.mockResolvedValueOnce([skill("frontend-design", "design", ["bot-2"])]);
  bundled.attach.mockResolvedValue({ ok: true });
  bundled.detach.mockResolvedValue({ ok: true });
  const { root, toggle } = await mount();

  await act(async () => toggle("frontend-design").click());
  expect(bundled.attach).toHaveBeenCalledWith({ botId: "bot-1", slug: "frontend-design" });
  expect(toggle("frontend-design").getAttribute("aria-checked")).toBe("true");

  await act(async () => toggle("frontend-design").click());
  expect(bundled.detach).toHaveBeenCalledWith({ botId: "bot-1", slug: "frontend-design" });
  expect(toggle("frontend-design").getAttribute("aria-checked")).toBe("false");
  act(() => root.unmount());
});

it("rolls the switch back and says so when saving fails", async () => {
  bundled.list.mockResolvedValueOnce([skill("frontend-design", "design")]);
  bundled.attach.mockRejectedValueOnce(new Error("offline"));
  const { container, root, toggle } = await mount();

  await act(async () => toggle("frontend-design").click());

  expect(toggle("frontend-design").getAttribute("aria-checked")).toBe("false");
  expect(container.textContent).toContain("Could not update skill");
  act(() => root.unmount());
});

it("says so when the catalog cannot load", async () => {
  bundled.list.mockRejectedValueOnce(new Error("offline"));
  const { container, root } = await mount();
  expect(container.textContent).toContain("Could not load");
  act(() => root.unmount());
});
