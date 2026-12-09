// Krypton fork, October 2026: one computer's command output never grows the shared supervisor
// without bound (a bot running `yes` or reading a huge file must not OOM-kill it).
import { Readable } from "node:stream";
import { resolveSupervisorToken } from "@krypton/core/node/secrets-guard";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getContainer: vi.fn() }));
vi.mock("dockerode", () => ({
  default: class {
    getContainer(id: string) {
      return mocks.getContainer(id);
    }
  },
}));

const headers = {
  authorization: `Bearer ${resolveSupervisorToken(process.env)}`,
  "content-type": "application/json",
  "x-krypton-bot-id": "bot",
  "x-krypton-space-id": "space",
};

/** A Docker multiplexed stdout frame. */
function frame(bytes: number): Buffer {
  const header = Buffer.alloc(8);
  header[0] = 1;
  header.writeUInt32BE(bytes, 4);
  return Buffer.concat([header, Buffer.alloc(bytes, 0x79)]);
}

function computer(exec: ReturnType<typeof vi.fn>) {
  return {
    inspect: vi.fn(async () => ({
      Config: {
        Labels: { "krypton.managed": "true", "krypton.botId": "bot", "krypton.spaceId": "space" },
      },
      State: { Running: true },
    })),
    exec,
  };
}

/** Endless output, counting how much of it was read. */
function endless(read: { frames: number }) {
  return Readable.from(
    (function* () {
      while (true) {
        read.frames++;
        yield frame(1024 * 1024);
      }
    })(),
  );
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("HOSTNAME", "");
  vi.stubEnv("DATA_DIR", "/tmp/krypton-output-cap-test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("command output cap", () => {
  it("stops reading an exec that prints forever and answers with an error", async () => {
    const read = { frames: 0 };
    const exec = vi.fn(async () => ({
      start: async () => endless(read),
      inspect: async () => ({ ExitCode: 0 }),
    }));
    mocks.getContainer.mockReturnValue(computer(exec));
    const { MAX_COMMAND_OUTPUT_BYTES, supervisorApp } = await import("./index.js");
    const response = await supervisorApp.request("/computers/c1/exec", {
      method: "POST",
      headers,
      body: JSON.stringify({ argv: ["yes"] }),
    });
    const events = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string; data?: string; code?: number });
    expect(events.at(-1)).toEqual({ type: "exit", code: 1 });
    expect(events.at(-2)?.data).toContain(`command output exceeded ${MAX_COMMAND_OUTPUT_BYTES}`);
    // Stopped right past the cap, not at the timeout.
    expect(read.frames).toBeLessThanOrEqual(MAX_COMMAND_OUTPUT_BYTES / (1024 * 1024) + 2);
  });

  it("reads a file only up to the default limit when the caller names none", async () => {
    const exec = vi.fn(async (_options: { Cmd?: string[] }) => ({
      start: async () => Readable.from([]),
      inspect: async () => ({ ExitCode: 42 }),
    }));
    mocks.getContainer.mockReturnValue(computer(exec));
    const { MAX_COMMAND_OUTPUT_BYTES, supervisorApp } = await import("./index.js");
    const response = await supervisorApp.request("/computers/c1/files?path=big.bin&mode=read", {
      headers,
    });
    expect(response.status).toBe(413);
    const argv = exec.mock.calls[0]?.[0]?.Cmd ?? [];
    expect(argv.at(-1)).toBe(String((MAX_COMMAND_OUTPUT_BYTES / 4) * 3));
  });
});
