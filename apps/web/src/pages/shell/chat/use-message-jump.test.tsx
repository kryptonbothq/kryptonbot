// @vitest-environment jsdom
// Added for the Krypton fork, October 2026: a "Needs you" jump lands on the question, or says why not.

import type { Bot } from "@krypton/contracts";
import { foldPeerReplies } from "@krypton/core";
import { deferred, flush } from "@krypton/core/test-async";
import { act, lazy, StrictMode, Suspense, useEffect, useRef, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import type { NavigateFunction } from "react-router-dom";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { SpaceQueries } from "../../../lib/query/query";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { useMessageJump } from "./use-message-jump";
import type { ThreadState } from "./use-thread-state";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@krypton/ui-web", () => ({ toast }));
vi.mock("@lingui/core/macro", () => ({
  t: (parts: TemplateStringsArray) => parts.join(""),
}));
vi.mock("../../../lib/query/query", () => ({ queryClient: {} }));
vi.mock("@krypton/core/query", () => ({ fetchFresh: () => Promise.resolve([]) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Jump = ReturnType<typeof useMessageJump>;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  toast.mockReset();
});

const message = (id: string) => ({ id, role: "bot", botId: "chief", blocks: [], createdAt: "" });

async function mountJump(search: string, pageMessages: ReturnType<typeof message>[], fail = false) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  document.body.innerHTML = '<textarea data-composer-input=""></textarea>';
  const page = { threadId: "t1", messages: pageMessages, olderCursor: null };
  const rpc = {
    threads: {
      get: fail
        ? vi.fn().mockRejectedValue(new Error("offline"))
        : vi.fn().mockResolvedValue({ threadId: "t1", botId: "chief", messages: [] }),
      messages: vi.fn().mockResolvedValue(page),
    },
  };
  const setSearchParams = vi.fn();
  const scroll = document.createElement("div");
  const thread = {
    snapshot: null,
    commitSnapshot: vi.fn(),
    routines: [],
    setRoutines: vi.fn(),
    routinesBotId: null,
    setRoutinesBotId: vi.fn(),
    expandedHistoryThread: { current: null },
    historyEpoch: { current: 0 },
    messageScroll: { current: scroll },
    pinnedAroundRef: { current: null },
  };
  const result: { current?: Jump } = {};
  function Probe() {
    const [searchParams, setParams] = useState(() => new URLSearchParams(search));
    result.current = useMessageJump({
      rpc: rpc as never,
      queries: { routines: { list: { queryOptions: () => ({}) } } } as never,
      thread: thread as never,
      commitComputer: vi.fn(),
      transcript: { messages: [], markerOf: new Map() } as never,
      active: { id: "chief" } as never,
      inGroup: false,
      groupId: undefined,
      activeBotId: { current: "chief" },
      activeGroupId: { current: undefined },
      searchParams,
      setSearchParams: ((next: URLSearchParams) => {
        setSearchParams(next);
        setParams(next);
      }) as never,
      setPanel: vi.fn(),
      setPanelState: vi.fn(),
      editRoutine: vi.fn(),
      resetRoutineTarget: vi.fn(),
    });
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  await act(async () => {
    await Promise.resolve();
  });
  return { result, rpc, setSearchParams, thread, root };
}

it("asks the transcript to land on the question and focus the answer", async () => {
  const { result, rpc, setSearchParams, root } = await mountJump("m=q1&answer=1", [message("q1")]);
  expect(rpc.threads.messages).toHaveBeenCalledWith({
    botId: "chief",
    around: { messageId: "q1" },
  });
  expect(result.current?.scrollRequest).toMatchObject({ messageId: "q1", focus: true });
  expect(toast).not.toHaveBeenCalled();
  expect(String(setSearchParams.mock.lastCall?.[0])).toBe("");
  act(() => root.unmount());
});

it("falls back to the chat end with a toast when the message is gone", async () => {
  const { result, setSearchParams, root } = await mountJump("m=gone&answer=1", [message("q1")]);
  expect(toast).toHaveBeenCalledWith("That message is no longer in this chat");
  expect(result.current?.scrollRequest).toBeNull();
  expect(document.activeElement?.hasAttribute("data-composer-input")).toBe(true);
  expect(String(setSearchParams.mock.lastCall?.[0])).toBe("");
  act(() => root.unmount());
});

it("says so when the message cannot be loaded", async () => {
  const { setSearchParams, root } = await mountJump("m=q1&answer=1", [], true);
  expect(toast).toHaveBeenCalledWith("Couldn't open that message");
  expect(document.activeElement?.hasAttribute("data-composer-input")).toBe(true);
  expect(String(setSearchParams.mock.lastCall?.[0])).toBe("");
  act(() => root.unmount());
});

it("focuses the composer at the chat end when the run has no message", async () => {
  const { rpc, setSearchParams, root } = await mountJump("answer=1", []);
  expect(rpc.threads.messages).not.toHaveBeenCalled();
  expect(document.activeElement?.hasAttribute("data-composer-input")).toBe(true);
  expect(String(setSearchParams.mock.lastCall?.[0])).toBe("");
  act(() => root.unmount());
});

const transcript = foldPeerReplies([], { includePeerReceipts: true });
const queries = {
  routines: {
    list: {
      queryOptions: () => ({ queryKey: ["routines"], queryFn: async () => [] }),
    },
  },
} as unknown as SpaceQueries;

/** Thread reads held until the test releases them, so the chat can change first. */
function heldRpc(withTarget = false) {
  const held = deferred();
  const rpc = {
    threads: {
      get: vi.fn(async () => {
        await held.promise;
        return { threadId: "thread-a", messages: [], olderCursor: null };
      }),
      messages: vi.fn(async ({ around }: { around: { messageId: string } }) => {
        await held.promise;
        const messages = withTarget ? [{ id: around.messageId, seq: 1, blocks: [] }] : [];
        return { threadId: "thread-a", messages, olderCursor: null };
      }),
    },
  } as unknown as ReturnType<typeof createSpaceRpc>;
  return { rpc, release: held.resolve, reject: held.reject };
}

function Harness({
  rpc,
  locations,
  navigateRef,
  jumpRef,
  exitChain,
  commitSnapshot = () => undefined,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  locations: string[];
  jumpRef?: { current: ((id: string) => void) | null };
  exitChain?: () => void;
  commitSnapshot?: ThreadState["commitSnapshot"];
  navigateRef: { current: NavigateFunction | null };
}) {
  const { kind, id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  navigateRef.current = useNavigate();
  const inGroup = kind === "group";
  const activeBotId = useRef<string | undefined>(undefined);
  activeBotId.current = inGroup ? undefined : id;
  const activeGroupId = useRef<string | undefined>(undefined);
  activeGroupId.current = inGroup ? id : undefined;
  const thread = {
    snapshot: null,
    commitSnapshot,
    routines: [],
    setRoutines: () => undefined,
    routinesBotId: null,
    setRoutinesBotId: () => undefined,
    expandedHistoryThread: useRef<string | null>(null),
    historyEpoch: useRef(0),
    messageScroll: useRef<HTMLDivElement>(null),
    pinnedAroundRef: useRef(null),
  } as unknown as ThreadState;
  const jump = useMessageJump({
    exitChain,
    rpc,
    queries,
    thread,
    commitComputer: () => undefined,
    transcript,
    active: inGroup ? undefined : ({ id } as Bot),
    inGroup,
    groupId: inGroup ? id : undefined,
    activeBotId,
    activeGroupId,
    searchParams,
    setSearchParams,
    setPanel: () => undefined,
    setPanelState: () => undefined,
    editRoutine: () => undefined,
    resetRoutineTarget: () => undefined,
  });
  if (jumpRef) jumpRef.current = jump.jumpToReplyMessage;
  useEffect(() => {
    locations.push(`${location.pathname}${location.search}`);
  }, [location.pathname, location.search]);
  return null;
}

it.each([
  { name: "bot", from: "/app/bot/bot-a" },
  { name: "group", from: "/app/group/group-a" },
])("leaves the chat opened while a $name jump was loading", async ({ from }) => {
  const { rpc, release } = heldRpc();
  const locations: string[] = [];
  const navigateRef: { current: NavigateFunction | null } = { current: null };
  const container = document.createElement("div");
  root = createRoot(container);
  act(() =>
    root?.render(
      <MemoryRouter initialEntries={[`${from}?m=message-a`]}>
        <Routes>
          <Route
            path="/app/:kind/:id"
            element={<Harness rpc={rpc} locations={locations} navigateRef={navigateRef} />}
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
  expect(rpc.threads.get).toHaveBeenCalledTimes(1);

  // The user opens another chat with its settings while the jump's reads are in flight.
  act(() => navigateRef.current?.("/app/bot/bot-b?settings=models"));
  await act(async () => {
    release();
    await flush();
  });

  expect(locations.at(-1)).toBe("/app/bot/bot-b?settings=models");
});

it.each(["success", "failure"])(
  "cleans up a same-chat message link after read %s",
  async (outcome) => {
    const { rpc, release, reject } = heldRpc();
    const commitSnapshot = vi.fn();
    const locations: string[] = [];
    const navigateRef: { current: NavigateFunction | null } = { current: null };
    const container = document.createElement("div");
    root = createRoot(container);
    act(() =>
      root?.render(
        <MemoryRouter initialEntries={["/app/bot/bot-a?m=message-a"]}>
          <Routes>
            <Route
              path="/app/:kind/:id"
              element={
                <Harness
                  commitSnapshot={commitSnapshot}
                  rpc={rpc}
                  locations={locations}
                  navigateRef={navigateRef}
                />
              }
            />
          </Routes>
        </MemoryRouter>,
      ),
    );
    await act(async () => {
      if (outcome === "failure") reject(new Error("History unavailable"));
      else release();
      await flush();
    });
    expect(commitSnapshot).toHaveBeenCalledTimes(outcome === "success" ? 1 : 0);
    expect(locations.at(-1)).toBe("/app/bot/bot-a");
  },
);

it("keeps a reply click ahead of a pending link when routines refresh", async () => {
  const { rpc, release } = heldRpc(true);
  const commitSnapshot = vi.fn();
  const exitChain = vi.fn();
  const jumpRef: { current: ((id: string) => void) | null } = { current: null };
  const navigateRef: { current: NavigateFunction | null } = { current: null };
  const locations: string[] = [];
  root = createRoot(document.createElement("div"));
  const render = () =>
    root?.render(
      <MemoryRouter initialEntries={["/app/bot/bot-a?m=message-a"]}>
        <Routes>
          <Route
            path="/app/:kind/:id"
            element={
              <Harness
                rpc={rpc}
                locations={locations}
                navigateRef={navigateRef}
                jumpRef={jumpRef}
                exitChain={exitChain}
                commitSnapshot={commitSnapshot}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );
  act(render);
  act(() => jumpRef.current?.("message-b"));
  // Harness supplies a new routines list on render.
  act(render);
  await act(async () => {
    release();
    await flush();
  });
  expect(exitChain).toHaveBeenCalledTimes(1);
  expect(exitChain).toHaveBeenCalledBefore(commitSnapshot);
  expect(commitSnapshot).toHaveBeenCalledTimes(1);
  expect(commitSnapshot.mock.calls[0]?.[0].messages[0]?.id).toBe("message-b");
  expect(locations.at(-1)).toBe("/app/bot/bot-a");
});

function Elsewhere({ locations }: { locations: string[] }) {
  const location = useLocation();
  useEffect(() => {
    locations.push(`${location.pathname}${location.search}`);
  }, [location.pathname, location.search]);
  return null;
}

it.each([
  { name: "bot", from: "/app/bot/bot-a" },
  { name: "group", from: "/app/group/group-a" },
])("stays on another page opened while a $name jump was loading", async ({ from }) => {
  const { rpc, release } = heldRpc();
  const locations: string[] = [];
  const navigateRef: { current: NavigateFunction | null } = { current: null };
  const container = document.createElement("div");
  root = createRoot(container);
  act(() =>
    root?.render(
      <MemoryRouter initialEntries={[`${from}?m=message-a`]}>
        <Routes>
          <Route path="/app/artifacts" element={<Elsewhere locations={locations} />} />
          <Route
            path="/app/:kind/:id"
            element={<Harness rpc={rpc} locations={locations} navigateRef={navigateRef} />}
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
  expect(rpc.threads.get).toHaveBeenCalledTimes(1);

  // The user leaves the chats for another page; the shell and its jump hook unmount.
  act(() => navigateRef.current?.("/app/artifacts?view=grid"));
  await act(async () => {
    release();
    await flush();
  });

  expect(locations.at(-1)).toBe("/app/artifacts?view=grid");
});

function LocationSpy({ locations }: { locations: string[] }) {
  const location = useLocation();
  useEffect(() => {
    locations.push(`${location.pathname}${location.search}`);
  }, [location.pathname, location.search]);
  return null;
}

it.each([
  { name: "bot", from: "/app/bot/bot-a" },
  { name: "group", from: "/app/group/group-a" },
])("stays on another page that is still loading when a $name jump finishes", async ({ from }) => {
  const { rpc, release } = heldRpc();
  const locations: string[] = [];
  const navigateRef: { current: NavigateFunction | null } = { current: null };
  // The page module never finishes loading, so Suspense hides the shell instead of unmounting it.
  const Loading = lazy(() => new Promise<{ default: () => null }>(() => undefined));
  const container = document.createElement("div");
  root = createRoot(container);
  act(() =>
    root?.render(
      <StrictMode>
        {/* As production's router: navigations commit at once rather than in a transition. */}
        <MemoryRouter initialEntries={[`${from}?m=message-a`]} useTransitions={false}>
          <LocationSpy locations={locations} />
          <Suspense fallback={null}>
            <Routes>
              <Route path="/app/artifacts" element={<Loading />} />
              <Route
                path="/app/:kind/:id"
                element={<Harness rpc={rpc} locations={[]} navigateRef={navigateRef} />}
              />
            </Routes>
          </Suspense>
        </MemoryRouter>
      </StrictMode>,
    ),
  );

  act(() => navigateRef.current?.("/app/artifacts?view=grid"));
  await act(async () => {
    release();
    await flush();
  });

  expect(locations.at(-1)).toBe("/app/artifacts?view=grid");
});

it("drops pending history when the same chat replaces its jump URL", async () => {
  const { rpc, release } = heldRpc(true);
  const commitSnapshot = vi.fn();
  const navigateRef: { current: NavigateFunction | null } = { current: null };
  root = createRoot(document.createElement("div"));
  act(() =>
    root?.render(
      <MemoryRouter initialEntries={["/app/group/group-a?m=message-a"]}>
        <Routes>
          <Route
            path="/app/:kind/:id"
            element={
              <Harness
                rpc={rpc}
                locations={[]}
                navigateRef={navigateRef}
                commitSnapshot={commitSnapshot}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
  expect(rpc.threads.messages).toHaveBeenCalledTimes(1);
  act(() => navigateRef.current?.("/app/group/group-a", { replace: true }));
  await act(async () => {
    release();
    await flush();
  });
  expect(commitSnapshot).not.toHaveBeenCalled();
});

it("keeps a repeated jump in the URL until its current reads finish", async () => {
  const first = heldRpc(true);
  const second = heldRpc(true);
  const rpc = second.rpc;
  vi.mocked(rpc.threads.get).mockImplementationOnce(first.rpc.threads.get);
  vi.mocked(rpc.threads.messages).mockImplementationOnce(first.rpc.threads.messages);
  const locations: string[] = [];
  const navigateRef: { current: NavigateFunction | null } = { current: null };
  const commitSnapshot = vi.fn();
  root = createRoot(document.createElement("div"));
  act(() =>
    root?.render(
      <StrictMode>
        <MemoryRouter initialEntries={["/app/group/group-a?m=message-a"]}>
          <Routes>
            <Route
              path="/app/:kind/:id"
              element={
                <Harness
                  rpc={rpc}
                  locations={locations}
                  navigateRef={navigateRef}
                  commitSnapshot={commitSnapshot}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    ),
  );
  expect(rpc.threads.messages).toHaveBeenCalledTimes(2);
  await act(async () => {
    first.release();
    await flush();
  });
  expect(locations.at(-1)).toBe("/app/group/group-a?m=message-a");
  await act(async () => {
    second.release();
    await flush();
  });
  expect(commitSnapshot).toHaveBeenCalledTimes(1);
  expect(locations.at(-1)).toBe("/app/group/group-a");
});
