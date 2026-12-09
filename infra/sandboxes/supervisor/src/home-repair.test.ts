// Krypton fork, October 2026: self-heal of owner-only permission drift in computer homes.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type Docker from "dockerode";
import { describe, expect, it, vi } from "vitest";
import { ComputerHomeNotWritableError } from "./home-ownership.js";
import type { HomeRepairResult } from "./home-repair.js";
import {
  createHomeSelfHeal,
  HOME_CHECK_PASS_TTL_MS,
  HOME_REPAIR_LABEL,
  HOME_REPAIR_SCRIPT,
  homeRepairContainerName,
  homeRepairContainerOptions,
  homeSelfHealEnabled,
  parseHomeRepairOutput,
  runHomeRepairContainer,
} from "./home-repair.js";

const target = {
  botId: "bot-1",
  uid: 1000,
  gid: 1000,
  serviceHomePath: "/data/homes/bot-1",
  homePath: "/srv/krypton/data/homes/bot-1",
};
const healed: HomeRepairResult = { exitCode: 0, fixed: 3, sample: ["go/pkg"], timedOut: false };
const owned = () => new ComputerHomeNotWritableError("computer home entry x is not writable", true);
const foreign = () =>
  new ComputerHomeNotWritableError("computer home entry y is not writable", false);

function heal(overrides: Partial<Parameters<typeof createHomeSelfHeal>[0]> = {}) {
  const log = vi.fn();
  const repair = vi.fn(async () => healed);
  const deps = { enabled: true, cooldownMs: 60_000, repair, log, now: () => 0, ...overrides };
  return { run: createHomeSelfHeal(deps), repair: deps.repair, log: deps.log };
}

describe("home self-heal switch", () => {
  it("is on by default and off only for explicit false values", () => {
    expect(homeSelfHealEnabled(undefined)).toBe(true);
    expect(homeSelfHealEnabled("")).toBe(true);
    expect(homeSelfHealEnabled("true")).toBe(true);
    for (const off of ["false", "FALSE", "0", "off", " no "]) {
      expect(homeSelfHealEnabled(off)).toBe(false);
    }
  });

  it("never repairs when disabled", async () => {
    const check = vi.fn().mockRejectedValue(owned());
    const { run, repair } = heal({ enabled: false, check });
    await expect(run(target)).rejects.toThrow(/not writable/);
    expect(repair).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe("home repair container", () => {
  const options = homeRepairContainerOptions(target, "sha256:abc");

  it("runs as the computer user, never root", () => {
    expect(options.User).toBe("1000:1000");
    expect(() => homeRepairContainerOptions({ ...target, uid: 0 }, "sha256:abc")).toThrow(/root/);
    expect(() => homeRepairContainerOptions({ ...target, gid: 0 }, "sha256:abc")).toThrow(/root/);
    expect(() => homeRepairContainerOptions({ ...target, uid: -1 }, "sha256:abc")).toThrow();
  });

  it("is locked down: no network, no capabilities, read-only rootfs, limits", () => {
    const host = options.HostConfig as typeof options.HostConfig & Record<string, unknown>;
    expect(host.NetworkMode).toBe("none");
    expect(host.CapDrop).toEqual(["ALL"]);
    expect(host.CapAdd).toBeUndefined();
    expect(host.Privileged).toBe(false);
    expect(host.SecurityOpt).toEqual(["no-new-privileges:true"]);
    expect(host.ReadonlyRootfs).toBe(true);
    expect(host.PidsLimit).toBeGreaterThan(0);
    expect(host.Memory).toBeGreaterThan(0);
    expect(host.NanoCpus).toBeGreaterThan(0);
    expect(Object.keys(host.Tmpfs)).toEqual(["/tmp"]);
    expect(host.Binds).toEqual([`${target.homePath}:/home/krypton`]);
    expect(host.Mounts).toBeUndefined();
    expect(host.PortBindings).toBeUndefined();
  });

  it("pins the image by ID and is not mistaken for a managed computer", () => {
    expect(options.Image).toBe("sha256:abc");
    expect(options.Labels[HOME_REPAIR_LABEL]).toBe("true");
    const labels: Record<string, string> = options.Labels;
    expect(labels["krypton.managed"]).toBeUndefined();
    expect(labels["krypton.botId"]).toBeUndefined();
    expect(homeRepairContainerName("a/b c")).toBe("krypton-home-repair-abc");
  });

  it("mounts a volume-backed home through the same subpath as the computer", () => {
    const volume = homeRepairContainerOptions(
      { ...target, homeVolume: { name: "krypton_data", subpath: "homes/bot-1" } },
      "sha256:abc",
    );
    expect(volume.HostConfig.Binds).toBeUndefined();
    expect(volume.HostConfig.Mounts).toEqual([
      expect.objectContaining({
        Type: "volume",
        Source: "krypton_data",
        Target: "/home/krypton",
        VolumeOptions: expect.objectContaining({ Subpath: "homes/bot-1" }),
      }),
    ]);
  });

  it("only chmods entries the uid owns, never follows symlinks, never chowns", () => {
    expect(options.Entrypoint).toEqual(["bash", "-c", HOME_REPAIR_SCRIPT, "home-repair"]);
    expect(options.Cmd).toEqual(["/home/krypton", "1000"]);
    // Fixed PATH and cwd: nothing the bot planted in its home can stand in for find or chmod.
    expect(options.Env).toEqual(["LD_PRELOAD=", "PATH=/usr/sbin:/usr/bin:/sbin:/bin"]);
    expect(options.WorkingDir).toBe("/");
    // find's errors are dropped so a hostile tree cannot flood the container log.
    expect(HOME_REPAIR_SCRIPT).toMatch(/\) 2>\/dev\/null \| awk/);
    expect(HOME_REPAIR_SCRIPT).toMatch(/find "\$1" -xdev ! -type l -uid "\$2"/);
    expect(HOME_REPAIR_SCRIPT).toMatch(/-type d ! -perm -u=rwx -exec chmod u\+rwx \{\} \\;/);
    expect(HOME_REPAIR_SCRIPT).toMatch(/! -type d ! -perm -u=r .*-exec chmod u\+rw \{\} \+/);
    expect(HOME_REPAIR_SCRIPT).toContain("pipefail");
    expect(HOME_REPAIR_SCRIPT).not.toMatch(/chown|-L\b|-follow|-H\b|sudo|\broot\b/);
  });

  it("keeps the guest integration script on the same repair command and flags", () => {
    const script = readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "../scripts/home-repair-guest-test.sh",
      ),
      "utf8",
    );
    expect(script).toContain(HOME_REPAIR_SCRIPT);
    for (const flag of [
      "--network none",
      "--cap-drop ALL",
      "--security-opt no-new-privileges",
      "--read-only",
      "--user 1000:1000",
    ]) {
      expect(script).toContain(flag);
    }
  });

  it("parses the fixed count and a short sample", () => {
    expect(parseHomeRepairOutput("go/pkg/a\n.\nfixed 812\n")).toEqual({
      fixed: 812,
      sample: ["go/pkg/a", "."],
    });
    expect(parseHomeRepairOutput("")).toEqual({ fixed: 0, sample: [] });
  });
});

function frame(text: string, stream = 1) {
  const body = Buffer.from(text);
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

function fakeDocker(wait: () => Promise<unknown>) {
  const container = {
    start: vi.fn(async () => undefined),
    wait: vi.fn(wait),
    kill: vi.fn(async () => undefined),
    logs: vi.fn(async () =>
      Buffer.concat([frame("go/pkg/x\n"), frame("find: denied\n", 2), frame("fixed 2\n")]),
    ),
    remove: vi.fn(async () => undefined),
  };
  const stale = { remove: vi.fn(async () => Promise.reject(new Error("no such container"))) };
  const docker = {
    getImage: vi.fn(() => ({ inspect: async () => ({ Id: "sha256:pinned" }) })),
    getContainer: vi.fn(() => stale),
    createContainer: vi.fn(async () => container),
  };
  return { docker: docker as unknown as Docker, raw: docker, container, stale };
}

describe("runHomeRepairContainer", () => {
  it("creates the pinned image by ID, reads stdout only, and always removes the container", async () => {
    const { docker, raw, container, stale } = fakeDocker(async () => ({ StatusCode: 0 }));
    const result = await runHomeRepairContainer(docker, "krypton-computer:latest", target, 1_000);
    expect(result).toEqual({ exitCode: 0, fixed: 2, sample: ["go/pkg/x"], timedOut: false });
    expect(stale.remove).toHaveBeenCalledWith({ force: true });
    expect(raw.createContainer).toHaveBeenCalledWith(
      expect.objectContaining({ Image: "sha256:pinned", name: "krypton-home-repair-bot-1" }),
    );
    expect(container.kill).not.toHaveBeenCalled();
    expect(container.remove).toHaveBeenCalledWith({ force: true });
  });

  it("kills and removes a repair that outlives its deadline", async () => {
    const { docker, container } = fakeDocker(() => new Promise(() => undefined));
    const result = await runHomeRepairContainer(docker, "img", target, 5);
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(container.kill).toHaveBeenCalled();
    expect(container.remove).toHaveBeenCalledWith({ force: true });
  });

  it("removes the container when start fails", async () => {
    const { docker, container } = fakeDocker(async () => ({ StatusCode: 0 }));
    container.start.mockRejectedValueOnce(new Error("start failed"));
    await expect(runHomeRepairContainer(docker, "img", target, 1_000)).rejects.toThrow(
      /start failed/,
    );
    expect(container.remove).toHaveBeenCalledWith({ force: true });
  });
});

describe("createHomeSelfHeal", () => {
  it("shares one walk between concurrent starts of the same home", async () => {
    let finish: () => void = () => undefined;
    const check = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { run } = heal({ check });
    const first = run(target);
    const second = run({ ...target, botId: "bot-2" });
    await vi.waitFor(() => expect(check).toHaveBeenCalled());
    finish();
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("remembers a passed walk for a while, then walks again", async () => {
    let clock = 0;
    const check = vi.fn().mockResolvedValue(undefined);
    const { run } = heal({ check, now: () => clock });
    await run(target);
    clock = HOME_CHECK_PASS_TTL_MS - 1;
    await run(target);
    expect(check).toHaveBeenCalledTimes(1);
    clock = HOME_CHECK_PASS_TTL_MS;
    await run(target);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("never remembers a failed walk", async () => {
    const check = vi.fn().mockRejectedValue(foreign());
    const { run } = heal({ check });
    await expect(run(target)).rejects.toThrow(/not writable/);
    await expect(run(target)).rejects.toThrow(/not writable/);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("does nothing extra when the home is already writable", async () => {
    const check = vi.fn().mockResolvedValue(undefined);
    const { run, repair, log } = heal({ check });
    await expect(run(target)).resolves.toBeUndefined();
    expect(repair).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("repairs uid-owned drift once, re-checks, and logs a healed audit line", async () => {
    const check = vi.fn().mockRejectedValueOnce(owned()).mockResolvedValueOnce(undefined);
    const { run, repair, log } = heal({ check });
    await expect(run(target)).resolves.toBeUndefined();
    expect(repair).toHaveBeenCalledTimes(1);
    expect(repair).toHaveBeenCalledWith(expect.objectContaining({ uid: 1000, gid: 1000 }));
    expect(check).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      "info",
      expect.objectContaining({
        "home.bot_id": "bot-1",
        "home.outcome": "healed",
        "home.fixed": 3,
        "home.sample": ["go/pkg"],
        "home.exit_code": 0,
        "home.duration_ms": expect.any(Number),
      }),
    );
  });

  it("does not repair entries owned by another user", async () => {
    const check = vi.fn().mockRejectedValue(foreign());
    const { run, repair } = heal({ check });
    await expect(run(target)).rejects.toThrow(/entry y/);
    expect(repair).not.toHaveBeenCalled();
  });

  it("does not repair other failures such as a missing home", async () => {
    const check = vi.fn().mockRejectedValue(new Error("computer home /x does not exist"));
    const { run, repair } = heal({ check });
    await expect(run(target)).rejects.toThrow(/does not exist/);
    expect(repair).not.toHaveBeenCalled();
  });

  it("throws the re-check error when entries remain unwritable after repair", async () => {
    const check = vi.fn().mockRejectedValueOnce(owned()).mockRejectedValueOnce(foreign());
    const { run, log } = heal({ check });
    await expect(run(target)).rejects.toThrow(/entry y/);
    expect(log).toHaveBeenCalledWith(
      "warn",
      expect.objectContaining({ "home.outcome": "still-failing" }),
    );
  });

  it("throws the original error when the repair container fails", async () => {
    const check = vi.fn().mockRejectedValue(owned());
    const repair = vi.fn().mockRejectedValue(new Error("docker down"));
    const { run, log } = heal({ check, repair });
    await expect(run(target)).rejects.toThrow(/entry x/);
    expect(check).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      "warn",
      expect.objectContaining({ "home.outcome": "repair-failed", "home.error": "docker down" }),
    );
  });

  it("allows one attempt per home per cooldown window", async () => {
    let clock = 0;
    const check = vi.fn().mockRejectedValue(owned());
    const { run, repair, log } = heal({ check, now: () => clock });
    await expect(run(target)).rejects.toThrow();
    clock = 59_999;
    await expect(run(target)).rejects.toThrow();
    expect(repair).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      "warn",
      expect.objectContaining({ "home.outcome": "skipped-cooldown" }),
    );
    await expect(run({ ...target, serviceHomePath: "/data/homes/bot-2" })).rejects.toThrow();
    expect(repair).toHaveBeenCalledTimes(2);
    clock = 60_000;
    await expect(run(target)).rejects.toThrow();
    expect(repair).toHaveBeenCalledTimes(3);
  });

  it("refuses to repair as root even if the check would allow it", async () => {
    const check = vi.fn().mockRejectedValue(owned());
    const { run, repair } = heal({ check });
    await expect(run({ ...target, uid: 0 })).rejects.toThrow(/entry x/);
    expect(repair).not.toHaveBeenCalled();
  });
});
