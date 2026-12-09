// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@krypton/ui-web", () => ({
  BotAvatar: () => <i />,
  Spinner: () => <i />,
}));
vi.mock("@krypton/i18n/activity", () => ({ runStatusLabel: () => "Running" }));
vi.mock("../space/ActivityList", () => ({ statusTone: () => "" }));
vi.mock("./chat/chat-shared", () => ({ FALLBACK_BOT_COLOR: "#000" }));
vi.mock("../../lib/query/query", () => ({ useSpaceQueries: () => ({}) }));

import type { RunTask } from "../../lib/run-tasks";
import { RunTaskRows } from "./run-task-list";

i18n.loadAndActivate({ locale: "en", messages: {} });

const task: RunTask = {
  runId: "r1",
  botId: "dev",
  botName: "Developer",
  groupId: null,
  status: "running",
  trigger: "user",
  origin: "Fix the build",
  startedAt: new Date(Date.now() - 90_000).toISOString(),
  updatedAt: new Date().toISOString(),
};

it("lists each running task and opens the clicked one", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onOpen = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider i18n={i18n}>
        <RunTaskRows tasks={[task]} botLook={() => undefined} onOpen={onOpen} />
      </I18nProvider>,
    );
  });
  const button = container.querySelector<HTMLButtonElement>("[data-testid=run-task-row]");
  expect(button?.getAttribute("aria-label")).toBe("Open Developer: Fix the build — Running");
  expect(container.textContent).toContain("Fix the build");
  expect(container.textContent).toContain("1m");
  await act(async () => button?.click());
  expect(onOpen).toHaveBeenCalledWith(task);
  await act(async () => root.unmount());
});

it("shows a run in the open chat as status, not a button", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <I18nProvider i18n={i18n}>
        <RunTaskRows
          tasks={[task]}
          botLook={() => undefined}
          onOpen={vi.fn()}
          canOpen={() => false}
        />
      </I18nProvider>,
    );
  });
  expect(container.querySelector("button")).toBeNull();
  expect(container.textContent).toContain("Fix the build");
  await act(async () => root.unmount());
});
