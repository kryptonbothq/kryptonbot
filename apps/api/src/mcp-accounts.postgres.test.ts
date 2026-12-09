import { randomUUID } from "node:crypto";
import { EncryptedSecretStore, withSecretPersistence } from "@krypton/adapters";
import type { Actor } from "@krypton/contracts";
import type { PrismaClient } from "@krypton/db";
import { createDb, runAsSystem, runAsTenant } from "@krypton/db";
import { createRouterClient } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

// Krypton fork, 2026-11-03: a second account of one connector, and members never see each other's.
describe.skipIf(!enabled)("MCP connector accounts (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let owner: Actor;
  let member: Actor;
  let installId: string;
  let firstId: string;
  let keyedId: string;
  const suffix = randomUUID();
  const organizationId = `accounts-org-${suffix}`;
  const secrets = new EncryptedSecretStore("fake-mcp-accounts-test-encryption-key");
  const botId = `accounts-bot-${suffix}`;
  const clientFor = (actor: Actor) =>
    createRouterClient(
      createRouter({
        prisma,
        secrets,
        remoteConnectors: {
          resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
        },
        events: { notify: vi.fn() },
        env: { webOrigin: "http://localhost:5173", defaultProvider: "fake", defaultModel: "fake" },
        dataDir: "/tmp/mcp-accounts-db-test",
      } as unknown as RouterDeps),
      { context: { actor } },
    );

  beforeAll(() =>
    runAsSystem("mcp accounts fixture", async () => {
      db = createDb(process.env.DATABASE_URL!);
      prisma = withSecretPersistence(db.prisma, secrets);
      const users = [`accounts-owner-${suffix}`, `accounts-member-${suffix}`];
      for (const id of users)
        await prisma.user.create({ data: { id, name: id, email: `${id}@example.test` } });
      await prisma.organization.create({
        data: { id: organizationId, name: "Accounts", slug: organizationId, createdAt: new Date() },
      });
      const spaceId = `accounts-space-${suffix}`;
      await prisma.space.create({
        data: {
          id: spaceId,
          organizationId,
          name: "General",
          isDefault: true,
          createdByUserId: users[0]!,
        },
      });
      await prisma.bot.create({
        data: { id: botId, spaceId, userId: users[0]!, name: "chief", color: "blue" },
      });
      const actorOf = (userId: string): Actor => ({
        spaceId,
        userId,
        email: `${userId}@example.test`,
        isDeploymentOwner: false,
      });
      owner = actorOf(users[0]!);
      member = actorOf(users[1]!);
      // What installing a plugin writes: one install, its connector row with the hashed slug.
      const install = await prisma.capabilityInstall.create({
        data: {
          spaceId,
          userId: owner.userId,
          kind: "plugin",
          name: "stripe",
          source: "https://github.com/example/stripe",
          allSpaces: true,
          config: {
            parts: ["connector"],
            description: "Stripe development plugin for Grok Build: payments.",
          },
        },
      });
      installId = install.id;
      const first = await prisma.mcpServer.create({
        data: {
          spaceId,
          userId: owner.userId,
          allSpaces: true,
          installId,
          slug: "stripe-0123456789ab",
          name: "stripe: stripe",
          description: "Installed from plugin stripe",
          transport: "streamable_http",
          endpoint: "https://mcp.stripe.test/mcp",
        },
      });
      firstId = first.id;
      const keyed = await prisma.mcpServer.create({
        data: {
          spaceId,
          userId: owner.userId,
          allSpaces: true,
          slug: "ledger",
          name: "Ledger",
          transport: "streamable_http",
          endpoint: "https://mcp.ledger.test/mcp",
          headers: { Authorization: true },
        },
      });
      keyedId = keyed.id;
    }),
  );
  afterAll(() =>
    runAsSystem("mcp accounts fixture", async () => {
      if (prisma) {
        await prisma.organization.deleteMany({ where: { id: organizationId } });
        await prisma.user.deleteMany({ where: { id: { in: [owner?.userId, member?.userId] } } });
        await prisma.$disconnect();
        await db.pool.end();
      }
      await secrets.close();
    }),
  );
  const asOwner = (fn: () => Promise<void>) => () => runAsTenant(owner, fn);
  const asMember = (fn: () => Promise<void>) => () => runAsTenant(member, fn);

  it(
    "lists an installed plugin in Krypton wording, whatever its stored text says",
    asOwner(async () => {
      const [row] = await clientFor(owner).capabilities.list();
      expect(row?.config.description).toBe("Stripe development plugin for Krypton: payments.");
      expect(JSON.stringify(row?.config)).not.toContain("Grok");
    }),
  );

  it(
    "adds a second account to the same install, names both, and keeps the app slug",
    asOwner(async () => {
      const second = await clientFor(owner).mcp.servers.addAccount({
        id: firstId,
        label: "Shop EU",
      });
      expect(second).toMatchObject({
        installId,
        accountLabel: "Shop EU",
        name: "stripe: Shop EU",
        endpoint: "https://mcp.stripe.test/mcp",
        hasSecret: false,
        allBots: false,
      });
      expect(second.slug).toMatch(/^stripe-[0-9a-f]{12}$/);
      expect(second.slug).not.toBe("stripe-0123456789ab");
      const rows = await clientFor(owner).mcp.servers.list();
      const first = rows.find((row) => row.id === firstId);
      expect(first?.accountLabel).toBe("Account 1");
      expect(rows.filter((row) => row.installId === installId)).toHaveLength(2);
      await expect(
        clientFor(owner).mcp.servers.addAccount({ id: firstId, label: "shop eu" }),
      ).rejects.toThrow(/already have an account/);
      // The first account is called "Account 1", so a new one cannot take that name.
      await expect(
        clientFor(owner).mcp.servers.addAccount({ id: firstId, label: "account 1" }),
      ).rejects.toThrow(/already have an account/);
    }),
  );

  it(
    "gives each account its own bots, and removing one leaves the other",
    asOwner(async () => {
      const rows = await clientFor(owner).mcp.servers.list();
      const second = rows.find((row) => row.accountLabel === "Shop EU")!;
      const picked = await clientFor(owner).mcp.servers.agents({
        id: second.id,
        allBots: false,
        botIds: [botId],
      });
      expect(picked.assignments.map((row) => row.botId)).toEqual([botId]);
      const assigned = await clientFor(owner).mcp.assignments.all();
      expect(assigned.some((row) => row.serverId === firstId)).toBe(false);

      const renamed = await clientFor(owner).mcp.servers.renameAccount({
        id: second.id,
        label: "Shop US",
      });
      expect(renamed).toMatchObject({ accountLabel: "Shop US", name: "stripe: Shop US" });

      await clientFor(owner).mcp.servers.remove({ id: second.id });
      const left = await clientFor(owner).mcp.servers.list();
      expect(left.some((row) => row.id === second.id)).toBe(false);
      expect(left.some((row) => row.id === firstId)).toBe(true);
      // The install and its first account are untouched.
      await runAsSystem("check the install is still there", async () => {
        expect(await prisma.capabilityInstall.count({ where: { id: installId } })).toBe(1);
      });
    }),
  );

  it(
    "a connector that takes a key needs the new account own key",
    asOwner(async () => {
      await expect(
        clientFor(owner).mcp.servers.addAccount({ id: keyedId, label: "Second ledger" }),
      ).rejects.toThrow(/Authorization/);
      const added = await clientFor(owner).mcp.servers.addAccount({
        id: keyedId,
        label: "Second ledger",
        headers: { Authorization: "Bearer second-key" },
      });
      expect(added).toMatchObject({ hasSecret: true, headerKeys: ["Authorization"] });
      const rows = await clientFor(owner).mcp.servers.list();
      expect(rows.find((row) => row.id === keyedId)?.hasSecret).toBe(false);
    }),
  );

  it(
    "another member never sees, adds to, renames or removes the owner accounts",
    asMember(async () => {
      expect(await clientFor(member).mcp.servers.list()).toEqual([]);
      await expect(
        clientFor(member).mcp.servers.addAccount({ id: firstId, label: "Mine" }),
      ).rejects.toThrow();
      await expect(
        clientFor(member).mcp.servers.renameAccount({ id: firstId, label: "Mine" }),
      ).rejects.toThrow();
      await expect(clientFor(member).mcp.servers.remove({ id: firstId })).rejects.toThrow();
      await runAsSystem("check the owner account is still there", async () => {
        expect(await prisma.mcpServer.count({ where: { id: firstId } })).toBe(1);
      });
    }),
  );
});
