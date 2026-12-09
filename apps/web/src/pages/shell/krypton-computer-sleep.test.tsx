// Krypton fork, October 2026: sleeping, waking (only when slow), awake and error states of the
// computer views, driven by the real computer states.
// @vitest-environment jsdom
import type { Bot, ComputerStatus } from "@krypton/contracts";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@krypton/ui-web", () => ({
  Spinner: () => null,
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
}));
vi.mock("../../components/computers/ComputersUnavailableHint", () => ({
  ComputersUnavailableHint: () => null,
}));
vi.mock("../routines/RoutineEditor", () => ({
  RoutineListHeader: () => null,
  RoutineListRow: () => null,
}));

import { ComputerPanel } from "./computers/computer-panel";
import { useKryptonComputerBooting, WAKE_FLASH_MS } from "./krypton-computer-sleep";

let container: HTMLDivElement;
let root: Root;

function status(state: ComputerStatus["state"]): ComputerStatus {
  return {
    botId: "bot-1",
    mode: "team",
    kind: "boat",
    state,
    controlHolder: "none",
    controlBotId: null,
    takeoverRequested: false,
    screenAvailable: false,
    screenWidth: 1280,
    screenHeight: 800,
    homeRevision: null,
    busyBotName: null,
    canUpdate: false,
    terminalAvailable: false,
  };
}

function Harness(props: {
  state: ComputerStatus["state"];
  booting?: boolean;
  open?: boolean;
  openComputer?: (botId?: string) => unknown;
}) {
  const node = useKryptonComputerBooting(
    status(props.state),
    props.booting ?? false,
    props.open ?? false,
    props.openComputer ?? (() => undefined),
  );
  return <div data-testid="harness">{node}</div>;
}

async function render(node: ReactNode) {
  await act(async () => root.render(node));
}

const text = () => container.textContent ?? "";
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((item) => item.textContent === label);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows Sleeping in the side panel box without a Wake button", async () => {
  await render(<Harness state="suspended" />);
  expect(text()).toContain("Sleeping");
  expect(text()).not.toContain("Opens in a few seconds");
  expect(button("Wake")).toBeUndefined();
});

it("offers Wake in the full window, which opens the computer like Start", async () => {
  const openComputer = vi.fn();
  await render(<Harness state="suspended" open openComputer={openComputer} />);
  expect(text()).toContain("Sleeping");
  expect(text()).toContain("Opens in a few seconds");
  await act(async () => button("Wake")?.click());
  expect(openComputer).toHaveBeenCalledWith("bot-1");
});

it("shows Waking up only once the wake takes longer than the flash threshold", async () => {
  await render(<Harness state="suspended" open />);
  await render(<Harness state="suspended" open booting />);
  expect(text()).toContain("Sleeping");
  expect(container.querySelector('[role="progressbar"]')).toBeNull();
  // The server's own "booting" state, while the client's boot request is still out.
  await render(<Harness state="booting" open booting />);
  await act(async () => vi.advanceTimersByTime(WAKE_FLASH_MS));
  expect(text()).toContain("Waking up…");
  expect(text()).not.toContain("Sleeping");
  expect(container.querySelector('[role="progressbar"]')?.getAttribute("aria-label")).toBe(
    "Waking up…",
  );
  expect(container.querySelector('[role="status"]')).not.toBeNull();
});

it("skips the waking state for an instant wake", async () => {
  await render(<Harness state="suspended" />);
  await render(<Harness state="suspended" booting />);
  await act(async () => vi.advanceTimersByTime(WAKE_FLASH_MS - 100));
  await render(<Harness state="running" />);
  await act(async () => vi.advanceTimersByTime(WAKE_FLASH_MS * 2));
  expect(text()).toBe("");
  expect(container.querySelector('[data-testid="krypton-computer-waking"]')).toBeNull();
});

it("keeps Booting live desktop for a first boot of a stopped computer", async () => {
  await render(<Harness state="stopped" />);
  await render(<Harness state="booting" />);
  await act(async () => vi.advanceTimersByTime(WAKE_FLASH_MS * 2));
  expect(text()).toBe("Booting live desktop…");
});

it("shows nothing over an awake computer", async () => {
  await render(<Harness state="running" />);
  expect(text()).toBe("");
});

const bot = { id: "bot-1", name: "Ada", color: "ink", status: "idle" } as Bot;

function Panel({ state, error }: { state: ComputerStatus["state"]; error?: ReactNode }) {
  const booting = useKryptonComputerBooting(status(state), false, false, () => undefined);
  return (
    <ComputerPanel
      bot={bot}
      computer={status(state)}
      computerOpen={false}
      embeddedScreenUrl={null}
      screenFrameRef={() => undefined}
      computerScreenError={error ?? null}
      computerBooting={booting}
      booting={false}
      showingRecoveryHint={false}
      showComputerRecoveryHint={false}
      onRecovered={() => undefined}
      onRecoveryDismissed={() => undefined}
      onOpen={() => undefined}
    />
  );
}

it("renders Sleeping in the side panel box, which still opens on click", async () => {
  await render(<Panel state="suspended" />);
  expect(container.querySelector('[data-testid="krypton-computer-sleeping"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="computer-preview-open"]')).not.toBeNull();
});

it("lets an error with Retry win over the sleeping state", async () => {
  const retry = vi.fn();
  await render(
    <Panel
      state="error"
      error={
        <div role="alert">
          <p>Computer failed to boot</p>
          <button type="button" onClick={retry}>
            Retry screen
          </button>
        </div>
      }
    />,
  );
  expect(text()).toContain("Computer failed to boot");
  expect(container.querySelector('[data-testid="krypton-computer-sleeping"]')).toBeNull();
  await act(async () => button("Retry screen")?.click());
  expect(retry).toHaveBeenCalledOnce();
});
