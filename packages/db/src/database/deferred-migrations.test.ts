import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deferredMigrationOptions,
  deployMigrations,
  heldBackMigrations,
} from "./deferred-migrations.js";

type Query = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
const database = vi.hoisted(() => ({
  connect: vi.fn(async () => undefined),
  query: vi.fn<Query>(),
}));

/** Each call is one `prisma migrate deploy`, which fails when it throws. */
const prisma = vi.hoisted(() => vi.fn<() => void>());
vi.mock("node:worker_threads", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    Worker: class extends EventEmitter {
      constructor() {
        super();
        let code = 0;
        try {
          prisma();
        } catch {
          code = 1;
        }
        setImmediate(() => this.emit("exit", code));
      }
    },
  };
});
vi.mock("pg", () => ({
  Client: class {
    connect = database.connect;
    query = database.query;
    end = async () => undefined;
  },
}));

const dbPackageDir = fileURLToPath(new URL("../..", import.meta.url));
const migrationsDir = mkdtempSync(path.join(tmpdir(), "deferred-migrations-unit-"));
mkdirSync(path.join(migrationsDir, "20000101000000_add"));
const migration = path.join(migrationsDir, "20000101000000_add", "migration.sql");
const addColumn = "ALTER TABLE probe ADD COLUMN extra INT;\n";
const migrateFailed = new Error("prisma migrate deploy exited with code 1");
const failedMigration = (logs: string) => [
  { id: "migration-1", migration_name: "20000101000000_add", logs },
];
const deploy = () =>
  deployMigrations({
    migrationUrl: "postgres://owner@db.invalid/app",
    dbPackageDir,
    migrationsDir,
    lockRetryDelaysMs: [0],
  });
/** Answers the queries a deploy makes, with `unfinished` as the migrations left half applied. */
const answering =
  (unfinished: unknown[]): Query =>
  async (sql) => ({
    rows: sql.includes("to_regclass")
      ? [{ exists: false }]
      : sql.includes("finished_at IS NULL")
        ? unfinished
        : [],
  });

describe("deployMigrations", () => {
  beforeEach(() => {
    writeFileSync(migration, addColumn);
    prisma.mockReset();
    database.connect.mockReset().mockResolvedValue(undefined);
    database.query.mockReset();
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  });
  afterEach(() => vi.mocked(process.stdout.write).mockRestore());
  afterAll(() => rmSync(migrationsDir, { recursive: true, force: true }));

  it("retries a migration that lost a lock even when comments mention transaction boundaries", async () => {
    writeFileSync(
      migration,
      `-- Quick to commit.\n${addColumn}-- Build the index concurrently later.\n`,
    );
    database.query.mockImplementation(answering(failedMigration("ERROR: 55P03 lock timeout")));
    prisma.mockImplementationOnce(() => {
      throw migrateFailed;
    });
    await expect(deploy()).resolves.toBeUndefined();
    expect(prisma).toHaveBeenCalledTimes(2);
  });

  it.each([
    "CREATE TABLE saved (id INT);\nALTER TABLE probe ADD COLUMN extra INT;",
    "BEGIN; SELECT '--'; COMMIT;",
    "/* -- */ CREATE INDEX CONCURRENTLY probe_idx ON probe (id);",
    "CREATE INDEX CONCURRENTLY probe_idx ON probe (id);",
  ])("does not roll back or retry after a lock conflict in %s", async (sql) => {
    writeFileSync(migration, sql);
    database.query.mockImplementation(answering(failedMigration("ERROR: 55P03 lock timeout")));
    prisma.mockImplementation(() => {
      throw migrateFailed;
    });
    await expect(deploy()).rejects.toEqual(migrateFailed);
    expect(prisma).toHaveBeenCalledTimes(1);
    expect(database.query).not.toHaveBeenCalledWith(
      expect.stringContaining("UPDATE _prisma_migrations"),
      expect.anything(),
    );
  });

  it("reports the migration's own failure when it did not lose a lock", async () => {
    database.query.mockImplementation(answering(failedMigration("ERROR: 42703 no such column")));
    prisma.mockImplementation(() => {
      throw migrateFailed;
    });
    await expect(deploy()).rejects.toEqual(migrateFailed);
    expect(prisma).toHaveBeenCalledTimes(1);
  });

  it("reports a failed lock check together with the migration's failure", async () => {
    const checkFailed = new Error("connection refused");
    database.query.mockImplementation(answering([]));
    prisma.mockImplementation(() => {
      // The check after the failed run is the next connection.
      database.connect.mockRejectedValueOnce(checkFailed);
      throw migrateFailed;
    });
    const failure = await deploy().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([migrateFailed, checkFailed]);
  });
});

// ponytail: an in-memory stand-in for the four statements the helper sends; the real database run
// is deferred-migrations.postgres.test.ts (VERIFY_DATABASE).
const seen = new Map<string, string | null>();
const holdingQuery: Query = async (sql, params = []) => {
  if (sql.includes("to_regclass")) return { rows: [{ exists: true }] };
  if (sql.includes("FROM _prisma_migrations"))
    return { rows: [{ migration_name: "20260101000000_init" }] };
  if (sql.startsWith("INSERT")) {
    const [names, release] = params as [string[], string | null];
    for (const name of names) if (!seen.has(name)) seen.set(name, release);
    return { rows: [] };
  }
  if (sql.startsWith("SELECT name, release")) {
    const names = params[0] as string[];
    return {
      rows: names.filter((n) => seen.has(n)).map((name) => ({ name, release: seen.get(name) })),
    };
  }
  return { rows: [] };
};

const heldDir = mkdtempSync(path.join(tmpdir(), "deferred-unit-"));
for (const [name, sql] of [
  ["20260101000000_init", "CREATE TABLE t (id INT, gone INT);\n"],
  ["20260201000000_drop_gone", "-- deferred\nALTER TABLE t DROP COLUMN gone;\n"],
]) {
  mkdirSync(path.join(heldDir, name!));
  writeFileSync(path.join(heldDir, name!, "migration.sql"), sql!);
}
const DROP = "20260201000000_drop_gone";
const held = (release: string, applyDeferred = false) =>
  heldBackMigrations("postgres://unused", heldDir, { release, applyDeferred });

describe("heldBackMigrations", () => {
  beforeEach(() => {
    seen.clear();
    database.query.mockReset().mockImplementation(holdingQuery);
  });
  afterAll(() => rmSync(heldDir, { recursive: true, force: true }));

  it("keeps holding a drop across restarts of the release that first saw it", async () => {
    expect(await held("aaaa1111")).toEqual([DROP]);
    expect(await held("aaaa1111")).toEqual([DROP]);
    expect(await held("bbbb2222")).toEqual([]);
  });

  it("never applies on its own when the release is unknown", async () => {
    expect(await held("")).toEqual([DROP]);
    expect(await held("")).toEqual([DROP]);
    // An unknown run records nothing, so the first known release still only starts the wait.
    expect(await held("aaaa1111")).toEqual([DROP]);
    expect(await held("", true)).toEqual([]);
  });

  it("applies a drop first seen before releases were recorded on the next known release", async () => {
    seen.set(DROP, null);
    expect(await held("cccc3333")).toEqual([]);
  });
});

describe("deferredMigrationOptions", () => {
  it("reads the release from GIT_SHA, then KRYPTON_GIT_SHA, and the operator override", () => {
    expect(deferredMigrationOptions({ GIT_SHA: " ABC123 " })).toEqual({
      release: "abc123",
      applyDeferred: false,
    });
    expect(deferredMigrationOptions({ KRYPTON_GIT_SHA: "def456" }).release).toBe("def456");
    expect(deferredMigrationOptions({ GIT_SHA: "unknown" }).release).toBe("");
    expect(deferredMigrationOptions({ KRYPTON_APPLY_DEFERRED_MIGRATIONS: "1" }).applyDeferred).toBe(
      true,
    );
  });
});
