// @vitest-environment jsdom
// Added for the Krypton fork, October 2026: clicking a "Needs you" item opens the exact question.
import type { RunActivityRow } from "@krypton/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const runs = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../lib/query/rpc", () => ({ rpc: { runs } }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((out, part, i) => out + part + (i < values.length ? String(values[i]) : ""), "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});

import { needsYouLink } from "../lib/needs-you";
import { NeedsYou } from "./NeedsYou";

const waiting: RunActivityRow = {
  runId: "run-1",
  botId: "chief",
  botName: "Chief",
  groupId: null,
  groupName: null,
  threadId: "thread-1",
  status: "waiting_input",
  trigger: "user",
  notificationsEnabled: true,
  promptSnippet: "Update from Developer 3: [RAK-380] Tray icon",
  agentMessage: null,
  messageId: "question-1",
  updatedAt: new Date().toISOString(),
};

afterEach(() => {
  document.body.innerHTML = "";
  runs.list.mockReset();
});

async function mount(refreshKey: string, onOpenRun: (run: RunActivityRow) => void) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom has no matchMedia; the bot avatar reads the reduced-motion preference.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<NeedsYou onOpenRun={onOpenRun} refreshKey={refreshKey} />);
  });
  return { root, container };
}

it("is a named button that opens the run's question link, every time it is clicked", async () => {
  runs.list.mockResolvedValue({ runs: [waiting] });
  const navigate = vi.fn();
  const { container, root } = await mount("a", (run) => navigate(needsYouLink(run)));
  const button = container.querySelector("button");
  expect(button?.getAttribute("type")).toBe("button");
  expect(button?.getAttribute("aria-label")).toMatch(
    /^Open Chief: Update from Developer 3: \[RAK-380\] Tray icon — /,
  );
  expect(button?.className).toContain("focus-visible:ring-2");
  await act(async () => button?.click());
  expect(navigate).toHaveBeenLastCalledWith("/app/chief?m=question-1&answer=1");
  // Already in Chief's chat: the second click still carries the jump, so the chat moves again.
  await act(async () => button?.click());
  expect(navigate).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});

it("re-polls right away when the open chat's run changes, so an answered item leaves", async () => {
  runs.list.mockResolvedValueOnce({ runs: [waiting] }).mockResolvedValueOnce({ runs: [] });
  const onOpenRun = vi.fn();
  const { container, root } = await mount("run-1:waiting_input", onOpenRun);
  expect(container.querySelectorAll("button")).toHaveLength(1);
  await act(async () => {
    root.render(<NeedsYou onOpenRun={onOpenRun} refreshKey="run-1:running" />);
  });
  expect(runs.list).toHaveBeenCalledTimes(2);
  expect(container.querySelectorAll("button")).toHaveLength(0);
  expect(container.textContent).toContain("No bot is waiting on you.");
  act(() => root.unmount());
});
