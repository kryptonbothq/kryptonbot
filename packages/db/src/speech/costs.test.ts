// Krypton fork test, December 2026: billed credits with no price for voice are refused.
import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";
import type { SpeechPrice } from "./costs.js";
import { admitLiveSpeech, admitSpeech, fundableSpeechMicros } from "./costs.js";

const prisma = {
  space: { findUnique: async () => ({ organizationId: "org-1" }) },
  deploymentSettings: { findUnique: async () => ({ modelCreditsEnabled: true }) },
} as unknown as PrismaClient;
const scope = { userId: "user-1", spaceId: "space-1" };
const price: SpeechPrice = {
  model: "voice",
  unit: "seconds",
  microsPerUnit: 100,
  maxRequestMicros: 60_000,
  source: "test",
  version: "1",
};

describe("speech without a billing configuration", () => {
  it("is refused while credits are on", async () => {
    vi.stubEnv("BILLING_CONFIGURATION", undefined);
    await expect(fundableSpeechMicros(prisma, scope)).resolves.toBe(0);
    await expect(
      runAsSystem("test", () => admitSpeech(prisma, scope, "openai", "synthesize", price)),
    ).rejects.toThrow("Voice is unavailable.");
    await expect(
      runAsSystem("test", () => admitLiveSpeech(prisma, scope, "openai", price, 60, 5)),
    ).rejects.toThrow("Voice is unavailable.");
  });
});
