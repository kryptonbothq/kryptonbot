// Krypton fork, October 2026: in-memory database and secret store for the Mailbux route tests.
import { vi } from "vitest";

/** Spaces space-free / space-pro (orgs of the same suffix). */
export function fakePrisma() {
  const servers: Array<Record<string, unknown>> = [];
  const secrets: Array<Record<string, unknown>> = [];
  const match = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) =>
      value && typeof value === "object" && "not" in value
        ? row[key] !== (value as { not: unknown }).not
        : row[key] === value,
    );
  const prisma = {
    servers,
    secrets,
    space: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        organizationId: `org-${where.id.split("-")[1]}`,
      })),
    },
    mcpServer: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const row = servers.find((item) => match(item, where));
        return row ? { ...row } : null;
      }),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        servers.filter((row) => match(row, where)).map((row) => ({ ...row })),
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        if (
          servers.some(
            (item) =>
              item.spaceId === data.spaceId &&
              item.userId === data.userId &&
              item.slug === data.slug,
          )
        )
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        const row = {
          id: `mcp-${servers.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          revision: 1,
          ...data,
        };
        servers.push(row);
        return { id: row.id };
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = servers.find((item) => item.id === where.id)!;
          Object.assign(row, { ...data, revision: Number(row.revision) + 1 });
          return row;
        },
      ),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        const index = servers.findIndex((row) => row.id === where.id);
        return servers.splice(index, 1)[0];
      }),
    },
    secret: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        secrets.push(data);
        return data;
      }),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const row = secrets.find((item) => match(item, where));
        return row ? { ...row } : null;
      }),
      deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const index = secrets.findIndex((row) => match(row, where));
        if (index >= 0) secrets.splice(index, 1);
        return { count: index >= 0 ? 1 : 0 };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
  };
  return prisma;
}

/** "Encrypts" by keeping plaintext aside; the stored ciphertext never holds it. */
export function fakeSecrets() {
  const plain = new Map<string, string>();
  return {
    plain,
    put: vi.fn(async (plaintext: string) => {
      const id = `sec-${plain.size + 1}`;
      plain.set(`enc:${id}`, plaintext);
      return { id, ref: `enc:${id}`, ciphertext: `enc:${id}` };
    }),
    load: vi.fn(async (ciphertext: string) => plain.get(ciphertext) ?? ""),
  };
}
