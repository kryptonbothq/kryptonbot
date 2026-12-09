// Krypton, 2026-11-12: the account's computer protection switch is off unless the account chose it.
import { expect, it, vi } from "vitest";
import {
  kryptonComputerProtection,
  kryptonComputerProtectionForSpace,
  kryptonSaveComputerProtection,
} from "./krypton-computer-protection.js";

function fakeDb(row: { computerProtection: boolean } | null, organizationId: string | null = "o1") {
  return {
    kryptonComputerSetting: {
      findUnique: vi.fn(async () => row),
      upsert: vi.fn(async () => ({})),
    },
    space: {
      findUnique: vi.fn(async () => (organizationId ? { organizationId } : null)),
    },
  } as never as Parameters<typeof kryptonComputerProtectionForSpace>[0] & {
    kryptonComputerSetting: { upsert: ReturnType<typeof vi.fn> };
  };
}

it("is off for an account that never chose", async () => {
  expect(await kryptonComputerProtection(fakeDb(null), "o1")).toBe(false);
  expect(await kryptonComputerProtection(fakeDb({ computerProtection: false }), "o1")).toBe(false);
  expect(await kryptonComputerProtection(fakeDb({ computerProtection: true }), "o1")).toBe(true);
});

it("reads the workspace's account, and is off when nothing can be read", async () => {
  expect(await kryptonComputerProtectionForSpace(fakeDb({ computerProtection: true }), "s1")).toBe(
    true,
  );
  expect(
    await kryptonComputerProtectionForSpace(fakeDb({ computerProtection: true }, null), "s1"),
  ).toBe(false);
  const broken = fakeDb(null);
  vi.mocked(broken.space.findUnique).mockRejectedValue(new Error("db down"));
  expect(await kryptonComputerProtectionForSpace(broken, "s1")).toBe(false);
});

it("saves the choice with who made it", async () => {
  const db = fakeDb(null);
  await kryptonSaveComputerProtection(db, { organizationId: "o1", enabled: true, userId: "u1" });
  expect(db.kryptonComputerSetting.upsert).toHaveBeenCalledWith({
    where: { organizationId: "o1" },
    create: { organizationId: "o1", computerProtection: true, updatedBy: "u1" },
    update: { computerProtection: true, updatedBy: "u1" },
  });
});
