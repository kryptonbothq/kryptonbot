// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ActiveBotGlyph } from "./CollaborationMarker";

it("closes the tasks popover when a row is clicked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <ActiveBotGlyph
        bots={[{ botId: "dev", color: "#14B8A6", status: "running" }]}
        label="Working…"
        tasks={{
          ariaLabel: "Show running tasks (1)",
          content: (
            <button type="button" data-testid="row">
              row
            </button>
          ),
        }}
      />,
    );
  });
  const trigger = container.querySelector<HTMLButtonElement>("[data-testid=working-tasks-trigger]");
  await act(async () => trigger?.click());
  expect(document.querySelector("[data-testid=row]")).not.toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>("[data-testid=row]")?.click());
  expect(document.querySelector("[data-testid=row]")).toBeNull();
  await act(async () => root.unmount());
});
