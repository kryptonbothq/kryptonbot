// Modified for the Krypton fork, October 2026: native crash-recovery boot regression.

import { ComputerBusyError, ComputerCapacityError } from "@krypton/adapters";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { beforeEach, expect, it, vi } from "vitest";
import { createRouter, type RouterDeps } from "./router.js";
import { handleRpcError } from "./rpc-errors.js";

const lifecycle = vi.hoisted(() => ({ acquire: vi.fn(), provision: vi.fn(), release: vi.fn() }));
vi.mock("@krypton/adapters", async (original) => ({
  ...(await original<typeof import("@krypton/adapters")>()),
  acquireComputerExecutionLease: lifecycle.acquire,
  provisionComputer: lifecycle.provision,
  releaseComputerExecutionLease: lifecycle.release,
}));
beforeEach(() => {
  vi.clearAllMocks();
  lifecycle.acquire.mockResolvedValue(null);
  lifecycle.provision.mockResolvedValue({ id: "runtime", providerRef: "runtime", kind: "docker" });
  lifecycle.release.mockResolvedValue(undefined);
});

function setup(kind = "docker") {
  const computer = {
    id: "computer",
    kind,
    state: "running",
    providerRef: "runtime",
    scope: "dedicated",
    controlHolder: "none",
    homeRevision: "empty",
  };
  const actor = {
    spaceId: "space",
    userId: "user",
    email: "fixture@example.test",
    isDeploymentOwner: true,
  };
  const deps = {
    prisma: {
      bot: { findFirst: vi.fn().mockResolvedValue({ id: "bot", name: "Fixture", computer }) },
      // A running computer is referenced at its planned size; none stored means the standard one.
      computer: {
        findUnique: vi.fn().mockResolvedValue(null),
        // No repair conflict for the computer status read.
        findFirst: vi.fn().mockResolvedValue(null),
      },
      computerExecutionLease: { findUnique: vi.fn().mockResolvedValue(null) },
      run: { findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue(null) },
      // The signed-in middleware reads the space's pause first.
      space: { findUnique: vi.fn().mockResolvedValue({ pausedAt: null }) },
      spaceMember: { count: vi.fn().mockResolvedValue(1) },
    },
    env: {
      sandboxProvider: kind,
      defaultProvider: "fake",
      defaultModel: "fake",
      webOrigin: "http://localhost",
      screenProxySecret: "test-only-secret",
    },
    // Plain provider: no pause check or running-bill hook.
    sandbox: {},
    jobs: { enqueue: vi.fn().mockResolvedValue(undefined) },
    // Boot announces the computer change to the space once its lease is released.
    events: { publishSpaceChange: vi.fn().mockResolvedValue(undefined) },
  } as unknown as RouterDeps;
  // Production maps a typed ClientError (ComputerBusyError) to its status in this interceptor.
  const handler = new RPCHandler(createRouter(deps), {
    clientInterceptors: [onError((error, { path }) => handleRpcError(error, path))],
  });
  return async () =>
    (
      await handler.handle(
        new Request("http://localhost/rpc/computer/boot", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { botId: "bot" } }),
        }),
        { prefix: "/rpc", context: { actor } },
      )
    ).response!;
}

it("never trusts a DB-only running Docker snapshot instead of admission", async () => {
  const call = setup();
  expect((await call()).status).toBe(200);
  expect(lifecycle.acquire).toHaveBeenCalledOnce();
  expect(lifecycle.provision).toHaveBeenCalledOnce();
  expect(lifecycle.release).toHaveBeenCalledOnce();
});

it("preserves the existing non-Docker running shortcut", async () => {
  expect((await setup("fake")()).status).toBe(200);
  expect(lifecycle.provision).not.toHaveBeenCalled();
});

it("returns sanitized recoverable uncertainty without claiming runtime success", async () => {
  lifecycle.provision.mockRejectedValue(new ComputerCapacityError(503));
  const response = await setup()();
  expect(response.status).toBe(503);
  expect(lifecycle.release).toHaveBeenCalledOnce();
  expect(await response.text()).not.toContain("runtime");
});

it("preserves the existing concurrent admission fence", async () => {
  lifecycle.acquire.mockRejectedValueOnce(new ComputerBusyError());
  const call = setup();
  expect((await call()).status).toBe(409);
  expect(lifecycle.provision).not.toHaveBeenCalled();
  expect((await call()).status).toBe(200);
  expect(lifecycle.provision).toHaveBeenCalledOnce();
});
