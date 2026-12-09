// Modified for the Krypton fork, October 2026: global computer admission.
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type Docker from "dockerode";
import type { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  computerBridgeNameFor,
  computerNetworkNameFor,
  containerCreateOptions,
  containerNameFor,
} from "./computer-spec.js";

const fixture = vi.hoisted(() => ({
  containers: new Map<string, ReturnType<typeof addContainer>>(),
  listError: false,
  createError: false,
  markerError: false,
  start: undefined as undefined | (() => Promise<void>),
  stop: undefined as undefined | (() => Promise<void>),
}));
vi.mock("dockerode", () => ({
  default: class {
    getImage() {
      return { inspect: async () => ({ Id: "current-image" }) };
    }
    async listContainers(options: Docker.ContainerListOptions) {
      if (fixture.listError) throw new Error("inventory unavailable");
      const labels = typeof options.filters === "object" ? (options.filters.label ?? []) : [];
      return [...fixture.containers.values()]
        .filter((c) =>
          labels.every((label: string) => {
            const [key, value] = label.split("=");
            return key !== undefined && c.info.Config.Labels[key] === value;
          }),
        )
        .map((c) => ({ Id: c.id, Image: c.info.Config.Image, Labels: c.info.Config.Labels }));
    }
    getContainer(id: string) {
      const container =
        fixture.containers.get(id) ??
        [...fixture.containers.values()].find((c) => c.info.Name === `/${id}`);
      if (!container)
        return {
          inspect: async () => {
            throw Object.assign(new Error("missing"), { statusCode: 404 });
          },
        };
      return container;
    }
    async createNetwork() {
      return { remove: async () => undefined };
    }
    getNetwork(name: string) {
      const target = [...fixture.containers.values()].find(
        (c) => c.info.HostConfig.NetworkMode === name,
      );
      return {
        inspect: async () => ({
          Containers: {},
          Options: target
            ? {
                "com.docker.network.bridge.name": computerBridgeNameFor(
                  target.info.Config.Labels["krypton.botId"]!,
                ),
              }
            : {},
        }),
        remove: async () => undefined,
      };
    }
    async createContainer(options: Docker.ContainerCreateOptions) {
      if (options.Labels?.["krypton.admission"] === "reserved") {
        const marker = addContainer(options.name!, "", "created", options);
        if (fixture.markerError) throw new Error("marker response lost");
        return marker;
      }
      if (fixture.createError) throw new Error("create unavailable");
      return addContainer(
        options.Labels!["krypton.botId"]!,
        options.Labels!["krypton.spaceId"]!,
        "created",
        options,
      );
    }
  },
}));
vi.mock("./egress-probe.js", () => ({
  EgressNotEnforced: class EgressNotEnforced extends Error {},
  verifyRestrictedEgress: async () => undefined,
}));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function addContainer(
  bot: string,
  space = bot,
  status = "running",
  options?: Docker.ContainerCreateOptions,
) {
  const container = {
    id: bot,
    inspectError: false,
    removeError: false,
    starts: 0,
    info: {
      Id: bot,
      Name: `/${options?.name ?? containerNameFor(bot)}`,
      Image: "current-image",
      Config: {
        ...options,
        Image: options?.Image ?? "krypton/computer:local",
        User: options?.User ?? `${process.getuid?.() || 1000}:${process.getgid?.() || 1000}`,
        Labels: options?.Labels ?? {
          "krypton.managed": "true",
          "krypton.botId": bot,
          "krypton.spaceId": space,
        },
      },
      HostConfig: options?.HostConfig ?? {
        RestartPolicy: { Name: "no" },
        PortBindings: {},
        NetworkMode: computerNetworkNameFor(bot),
      },
      State: {
        Status: status,
        Running: status === "running",
        Paused: status === "paused",
        Restarting: status === "restarting",
      },
      NetworkSettings: {
        Networks: {
          [computerNetworkNameFor(bot)]: {
            MacAddress:
              options?.NetworkingConfig?.EndpointsConfig?.[computerNetworkNameFor(bot)]
                ?.MacAddress ?? "",
          },
        },
      },
    },
    async inspect() {
      if (this.inspectError) throw new Error("inspect unavailable");
      return this.info;
    },
    async start() {
      this.starts++;
      await fixture.start?.();
      this.info.State.Status = "running";
      this.info.State.Running = true;
    },
    async stop() {
      await fixture.stop?.();
      this.info.State.Status = "exited";
      this.info.State.Running = false;
    },
    async remove(options?: { force?: boolean }) {
      if (this.removeError || (this.info.State.Running && !options?.force))
        throw new Error("remove failed");
      fixture.containers.delete(bot);
    },
    async exec() {
      return { start: async () => Readable.from([]), inspect: async () => ({ ExitCode: 0 }) };
    },
  };
  fixture.containers.set(bot, container);
  return container;
}

let app: Hono;
let data: string;
async function restart() {
  vi.resetModules();
  // A fresh module represents a supervisor restart; Docker inventory survives.
  app = (await import("./index.js")).supervisorApp;
}
beforeEach(async () => {
  fixture.containers.clear();
  fixture.listError = false;
  fixture.createError = false;
  fixture.markerError = false;
  fixture.start = undefined;
  fixture.stop = undefined;
  data = mkdtempSync(path.join(tmpdir(), "krypton-admission-"));
  vi.stubEnv("DATA_DIR", data);
  vi.stubEnv("HOSTNAME", "");
  vi.stubEnv("SANDBOX_SCREEN_NETWORK", "published");
  vi.stubEnv("SANDBOX_COMPUTER_EGRESS", "open");
  vi.stubEnv("SANDBOX_MAX_ACTIVE_COMPUTERS", "2");
  vi.stubEnv("SANDBOX_MAX_COMPUTERS_PER_SPACE", "0");
  vi.stubEnv("SANDBOX_SUPERVISOR_TOKEN", "admission-test-token-at-least-32-characters");
  await restart();
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(data, { recursive: true, force: true });
});
function request(bot: string, space = bot, action = "", signal?: AbortSignal) {
  const homePath = path.join(data, "homes", bot);
  mkdirSync(homePath, { recursive: true, mode: 0o777 });
  chmodSync(homePath, 0o777);
  return app.request(
    action ? `/computers/${bot}${action === "delete" ? "" : `/${action}`}` : "/computers",
    {
      method: action === "delete" ? "DELETE" : "POST",
      signal,
      headers: {
        authorization: "Bearer admission-test-token-at-least-32-characters",
        "content-type": "application/json",
        "x-krypton-bot-id": bot,
        "x-krypton-space-id": space,
      },
      ...(!action ? { body: JSON.stringify({ botId: bot, spaceId: space, homePath }) } : {}),
    },
  );
}

it("admits only one simultaneous different-space boot into the last global slot", async () => {
  addContainer("occupied");
  const responses = await Promise.all([request("alpha"), request("beta")]);
  expect(
    responses.map((r) => r.status).sort(),
    (await Promise.all(responses.map((r) => r.clone().text()))).join("; "),
  ).toEqual([200, 429]);
  expect([...fixture.containers.values()].filter((c) => c.info.State.Running)).toHaveLength(2);
});
it("refuses stopped resume at capacity but reuses an already running computer", async () => {
  addContainer("first");
  addContainer("second");
  const stopped = addContainer("stopped", "stopped", "exited");
  expect((await request("stopped")).status).toBe(429);
  expect(stopped.info.State.Running).toBe(false);
  expect((await request("first")).status).toBe(200);
});
it("deduplicates simultaneous same-bot resume requests", async () => {
  const stopped = addContainer("same", "same", "exited");
  const responses = await Promise.all([request("same"), request("same")]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect(stopped.starts).toBe(1);
});
it("holds capacity through an in-flight start even when its caller cancels", async () => {
  addContainer("occupied");
  const entered = deferred();
  const release = deferred();
  fixture.start = async () => {
    entered.resolve();
    await release.promise;
  };
  const controller = new AbortController();
  const first = request("pending", "pending", "", controller.signal);
  await entered.promise;
  controller.abort();
  const second = request("next");
  release.resolve();
  await first;
  expect((await second).status).toBe(429);
});
it("does not start a request cancelled before admission", async () => {
  const controller = new AbortController();
  controller.abort();
  expect(
    (await request("cancelled", "cancelled", "", controller.signal)).status,
  ).toBeGreaterThanOrEqual(400);
  expect(fixture.containers.size).toBe(0);
});
it("reconciles running, provisioning, paused and restarting inventory after supervisor restart", async () => {
  for (const state of ["running", "created", "paused", "restarting"]) {
    fixture.containers.clear();
    addContainer("occupied");
    addContainer("recovered", "recovered", state);
    await restart();
    expect((await request("next")).status, state).toBe(429);
  }
});
it("fails closed on unavailable inventory or an uncertain inspect", async () => {
  fixture.listError = true;
  expect((await request("next")).status).toBe(503);
  fixture.listError = false;
  addContainer("unknown").inspectError = true;
  expect((await request("next")).status).toBe(503);
  expect(fixture.containers.has("next")).toBe(false);
});
it("keeps the slot after a start response is lost but Docker started the computer", async () => {
  addContainer("occupied");
  fixture.start = async () => {
    const info = fixture.containers.get("lost")!.info;
    info.State.Running = true;
    info.State.Status = "running";
    throw new Error("start response lost");
  };
  expect((await request("lost")).status).toBe(500);
  fixture.start = undefined;
  await restart();
  expect((await request("next")).status).toBe(429);
});
it("retains uncertain create capacity until the same bot retries successfully", async () => {
  addContainer("occupied");
  fixture.createError = true;
  expect((await request("failed")).status).toBe(500);
  fixture.createError = false;
  await restart();
  expect((await request("next")).status).toBe(429);
  expect((await request("failed")).status).toBe(200);
});
it("retains a lost resume reservation across restart even while the target still reports exited", async () => {
  addContainer("occupied");
  addContainer("pending", "pending", "exited");
  fixture.start = async () => {
    throw new Error("resume response lost");
  };
  expect((await request("pending")).status).toBe(500);
  fixture.start = undefined;
  await restart();
  expect((await request("next")).status).toBe(429);
  expect((await request("pending")).status).toBe(200);
  expect((await request("pending", "pending", "delete")).status).toBe(200);
  expect((await request("next")).status).toBe(200);
});
it("does not start a target after uncertain durable marker creation", async () => {
  addContainer("occupied");
  fixture.markerError = true;
  expect((await request("pending")).status).toBe(503);
  expect(fixture.containers.has("pending")).toBe(false);
  fixture.markerError = false;
  await restart();
  expect((await request("next")).status).toBe(429);
  expect((await request("pending")).status).toBe(200);
});
it("does not free a slot after failed stop or delete", async () => {
  const first = addContainer("first");
  addContainer("second");
  fixture.stop = async () => {
    throw new Error("stop failed");
  };
  expect((await request("first", "first", "stop")).status).toBe(500);
  expect((await request("next")).status).toBe(429);
  first.removeError = true;
  expect((await request("first", "first", "delete")).status).toBe(500);
  expect((await request("next")).status).toBe(429);
});
it("serializes stop against same-bot resume and then rechecks admission", async () => {
  addContainer("first");
  addContainer("second");
  const entered = deferred();
  const release = deferred();
  fixture.stop = async () => {
    entered.resolve();
    await release.promise;
  };
  const stop = request("first", "first", "stop");
  await entered.promise;
  const resume = request("first");
  release.resolve();
  expect((await stop).status).toBe(200);
  expect((await resume).status).toBe(200);
  expect(fixture.containers.get("first")!.info.State.Running).toBe(true);
});
it("replaces an incompatible running computer at capacity without giving away its slot", async () => {
  addContainer("first").info.Image = "old-image";
  addContainer("second");
  const results = await Promise.all([request("first"), request("next")]);
  expect(results.map((r) => r.status)).toEqual([200, 429]);
});
it("refuses incompatible stopped replacement at capacity and never ignores failed removal", async () => {
  addContainer("first");
  addContainer("second");
  const old = addContainer("old", "old", "exited");
  old.info.Image = "old-image";
  expect((await request("old")).status).toBe(429);
  fixture.containers.delete("second");
  old.removeError = true;
  expect((await request("old")).status).toBe(500);
  expect(fixture.containers.get("old")).toBe(old);
});
it("preserves identity checks before lifecycle mutations", async () => {
  const first = addContainer("first", "owner");
  expect((await request("first", "foreign", "stop")).status).toBe(403);
  expect(first.info.State.Running).toBe(true);
});

it.each(["-1", "1.5", "unlimited", "NaN", "0x10", "9007199254740992"])(
  "rejects invalid global limit %s before serving requests",
  async (value) => {
    vi.stubEnv("SANDBOX_MAX_ACTIVE_COMPUTERS", value);
    await expect(restart()).rejects.toThrow("SANDBOX_MAX_ACTIVE_COMPUTERS");
  },
);
it("allows an explicit zero cap and validates inventory even without a cap", async () => {
  vi.stubEnv("SANDBOX_MAX_ACTIVE_COMPUTERS", "0");
  await restart();
  addContainer("first");
  addContainer("second");
  addContainer("third", "third", "exited");
  expect((await request("third")).status).toBe(200);
  fixture.listError = true;
  expect((await request("first")).status).toBe(503);
});
it("deduplicates same-bot fresh boots at the global cap", async () => {
  addContainer("occupied");
  const responses = await Promise.all([request("same"), request("same")]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect(fixture.containers.get("same")!.starts).toBe(1);
});
it("counts multiple actual active containers with the same bot label separately", async () => {
  addContainer("first");
  addContainer("second");
  addContainer("duplicate").info.Config.Labels["krypton.botId"] = "first";
  expect((await request("first")).status).toBe(429);
});
it("releases capacity after confirmed stop and confirmed delete", async () => {
  addContainer("first");
  addContainer("second");
  expect((await request("first", "first", "stop")).status).toBe(200);
  expect((await request("next")).status).toBe(200);
  expect((await request("second", "second", "delete")).status).toBe(200);
  expect((await request("last")).status).toBe(200);
});
it("retains created inventory and its marker when failed-start cleanup also fails", async () => {
  addContainer("occupied");
  fixture.start = async () => {
    fixture.containers.get("pending")!.removeError = true;
    throw new Error("unknown start");
  };
  expect((await request("pending")).status).toBe(500);
  fixture.start = undefined;
  await restart();
  expect((await request("next")).status).toBe(429);
  expect((await request("pending")).status).toBe(200);
});
it("does not create a queued request after it is cancelled", async () => {
  const entered = deferred();
  const release = deferred();
  fixture.start = async () => {
    entered.resolve();
    await release.promise;
  };
  const first = request("first");
  await entered.promise;
  const controller = new AbortController();
  const queued = request("queued", "queued", "", controller.signal);
  controller.abort();
  release.resolve();
  expect((await first).status).toBe(200);
  expect((await queued).status).toBeGreaterThanOrEqual(400);
  expect(fixture.containers.has("queued")).toBe(false);
});

it.each(["mac", "NET_RAW", "NET_ADMIN", "privileged", "cap-drop", "ipv6-all", "ipv6-default"])(
  "replaces a restricted computer whose actual %s policy is unsafe",
  async (field) => {
    vi.stubEnv("SANDBOX_COMPUTER_EGRESS", "restricted");
    await restart();
    const options = containerCreateOptions({
      name: containerNameFor("first"),
      image: "krypton/computer:local",
      botId: "first",
      spaceId: "first",
      homePath: path.join(data, "homes", "first"),
      networkMode: computerNetworkNameFor("first"),
      egress: "restricted",
    });
    const old = addContainer("first", "first", "exited", options);
    if (field === "mac")
      old.info.NetworkSettings.Networks[computerNetworkNameFor("first")]!.MacAddress =
        "02:00:00:00:00:02";
    if (field === "NET_RAW" || field === "NET_ADMIN") old.info.HostConfig.CapAdd = [field];
    if (field === "privileged") old.info.HostConfig.Privileged = true;
    if (field === "cap-drop") old.info.HostConfig.CapDrop = [];
    if (field === "ipv6-all") old.info.HostConfig.Sysctls!["net.ipv6.conf.all.disable_ipv6"] = "0";
    if (field === "ipv6-default")
      old.info.HostConfig.Sysctls!["net.ipv6.conf.default.disable_ipv6"] = "0";
    const response = await request("first");
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ resumed: false });
    expect(fixture.containers.get("first")).not.toBe(old);
  },
);
it("rejects shared internal networking with restricted egress", async () => {
  vi.stubEnv("SANDBOX_COMPUTER_EGRESS", "restricted");
  vi.stubEnv("SANDBOX_SCREEN_NETWORK", "internal");
  await expect(restart()).rejects.toThrow("dedicated networks");
});
it("reserves the existing per-space cap when a create response is uncertain", async () => {
  vi.stubEnv("SANDBOX_MAX_COMPUTERS_PER_SPACE", "1");
  fixture.createError = true;
  expect((await request("pending", "shared")).status).toBe(500);
  fixture.createError = false;
  await restart();
  expect((await request("next", "shared")).status).toBe(429);
  expect((await request("pending", "shared")).status).toBe(200);
});
it.each(["always", undefined])(
  "replaces an existing computer with unsafe restart policy %s",
  async (policy) => {
    const old = addContainer("first");
    old.info.HostConfig.RestartPolicy = policy ? { Name: policy } : undefined;
    const response = await request("first");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ resumed: false });
  },
);
