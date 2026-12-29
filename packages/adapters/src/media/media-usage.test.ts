// Krypton fork test, December 2026: billed credits with no price for media are refused.
import type { PrismaClient } from "@krypton/db";
import { describe, expect, it, vi } from "vitest";
import type { ResolvedMediaSource } from "./media-sources.js";
import { hostedMediaBilling } from "./media-usage.js";
import { MEDIA_REFUSALS } from "./media-usage.prompt.js";

const prisma = {
  deploymentSettings: { findUnique: async () => ({ modelCreditsEnabled: true }) },
  space: { findUnique: async () => ({ organizationId: "org-1" }) },
} as unknown as PrismaClient;
const source = {
  record: { kind: "hosted" },
  provider: { id: "hosted", prices: { imageMicros: 40_000, videoMicros: 500_000 } },
} as unknown as ResolvedMediaSource;
const run = { id: "run-1", botId: "bot-1", userId: "user-1", spaceId: "space-1" };

describe("hosted media without a billing configuration", () => {
  it.each(["image", "video"] as const)("refuses %s while credits are on", async (kind) => {
    vi.stubEnv("BILLING_CONFIGURATION", undefined);
    await expect(hostedMediaBilling(prisma, source, run)!.price(kind)).resolves.toEqual({
      error: MEDIA_REFUSALS.unavailable,
    });
  });
});
