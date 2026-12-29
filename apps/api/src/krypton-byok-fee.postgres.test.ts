// Krypton fork test, October 2026: without a BILLING_CONFIGURATION, own-key use is free and unlimited.
import type { Actor } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The test setup turns upstream's fee on for upstream's suites (and may already have loaded the
// modules), so load fresh copies with the Krypton default: the variable unset.
async function loadWithoutFee() {
  const previous = process.env.KRYPTON_BYOK_FEE_ENABLED;
  delete process.env.KRYPTON_BYOK_FEE_ENABLED;
  vi.resetModules();
  try {
    const [contracts, db, adapters, billing] = await Promise.all([
      import("@krypton/contracts"),
      import("@krypton/db"),
      import("@krypton/adapters"),
      import("./billing/billing.js"),
    ]);
    return { contracts, db, adapters, billing };
  } finally {
    if (previous === undefined) delete process.env.KRYPTON_BYOK_FEE_ENABLED;
    else process.env.KRYPTON_BYOK_FEE_ENABLED = previous;
  }
}

let mods: Awaited<ReturnType<typeof loadWithoutFee>>;
// A fresh module graph takes a while to load on a busy machine.
beforeAll(async () => {
  mods = await loadWithoutFee();
}, 180_000);
// The test setup sells test plans; Krypton sells no own-key plan.
beforeEach(() => {
  vi.stubEnv("BILLING_CONFIGURATION", undefined);
});

describe("own-key fee is off by default", () => {
  it("has no price and never gates own-key access", () => {
    const { contracts, db } = mods;
    expect(contracts.BYOK_MONTHLY_PRICE_CENTS).toBeNull();
    const expired = new Date(Date.now() - 1000);
    expect(
      db.hasModelAccess({ mode: "byok", balanceMicros: 0n, byokFreeUntil: expired }, null),
    ).toBe(true);
    expect(db.hasModelAccess({ mode: "byok", balanceMicros: 0n, byokFreeUntil: null }, null)).toBe(
      true,
    );
  });
});

const dbTests = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;
dbTests("own-key plan without the fee", () => {
  const stamp = `${process.pid}-${Date.now()}`;
  const userId = `kbyok-owner-${stamp}`,
    organizationId = `kbyok-org-${stamp}`,
    spaceId = `kbyok-space-${stamp}`;
  const actor: Actor = {
    userId,
    spaceId,
    email: `kbyok-${stamp}@krypton.test`,
    isDeploymentOwner: false,
  };
  let prisma: PrismaClient,
    db: { prisma: PrismaClient; pool: { end(): Promise<void> } },
    service: ReturnType<
      Awaited<ReturnType<typeof loadWithoutFee>>["billing"]["createBillingService"]
    >;
  beforeAll(async () => {
    db = mods.db.createDb(process.env.DATABASE_URL!);
    prisma = mods.db.asSystem(db.prisma);
    const createdAt = new Date();
    await prisma.user.create({
      data: { id: userId, name: "Demo owner", email: actor.email, emailVerified: false },
    });
    await prisma.organization.create({
      data: { id: organizationId, name: "Own-key fixture", slug: organizationId, createdAt },
    });
    await prisma.space.create({
      data: { id: spaceId, organizationId, name: "Personal", isDefault: true },
    });
    await prisma.member.create({
      data: { id: `member-${stamp}`, organizationId, userId, role: "owner", createdAt },
    });
    const provider = new mods.adapters.BillingEmulator({
      modelCredits: true,
      namespace: `kbyok-${stamp}`,
    });
    service = mods.billing.createBillingService({
      prisma,
      provider,
      webOrigin: "https://example.test",
    });
  });
  afterAll(async () => {
    await prisma.organization.delete({ where: { id: organizationId } });
    await prisma.user.delete({ where: { id: userId } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  it("keeps access after upstream's free period ends, with no countdown or price", async () => {
    // The upstream migration gives existing own-key accounts a 30-day free period.
    await prisma.modelCreditAccount.create({
      data: { organizationId, mode: "byok", byokFreeUntil: new Date(Date.now() - 1000) },
    });
    await expect(service.selectFunding(actor, "byok")).resolves.toEqual({ ok: true });
    await expect(service.status(actor)).resolves.toMatchObject({
      access: true,
      funding: "byok",
      byokPriceCents: null,
      byokFreeUntil: null,
    });
    await expect(mods.db.spaceHasModelAccess(prisma, spaceId)).resolves.toBe(true);
  });

  it("offers no own-key checkout, so nothing is ever charged", async () => {
    await expect(service.checkout(actor)).rejects.toThrow();
    expect(await mods.db.billingAccountForOrganization(prisma, organizationId)).toBeNull();
  });
});
