// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { Client } from "pg";

/** First line of a migration that may only run once the release before it has stopped. */
export const DEFERRED_MIGRATION_MARKER = "-- deferred";

export interface DeferredMigrationOptions {
  /** The release doing this run (the image's GIT_SHA). Empty when unknown. */
  release?: string;
  /** Operator override: apply every pending deferred migration now. */
  applyDeferred?: boolean;
}

/** Release identity and override for a migration run, from the environment. */
export function deferredMigrationOptions(
  env: Record<string, string | undefined> = process.env,
): DeferredMigrationOptions {
  const sha = (env.GIT_SHA?.trim() || env.KRYPTON_GIT_SHA?.trim() || "").toLowerCase();
  return {
    release: sha === "unknown" ? "" : sha,
    applyDeferred: env.KRYPTON_APPLY_DEFERRED_MIGRATIONS === "1",
  };
}

/** Finished migrations, or undefined on a database no migration run has touched. */
async function appliedMigrations(client: Client): Promise<Set<string> | undefined> {
  const { rows: tables } = await client.query<{ exists: boolean }>(
    "SELECT to_regclass('_prisma_migrations') IS NOT NULL AS exists",
  );
  if (!tables[0]?.exists) return undefined;
  const { rows } = await client.query<{ migration_name: string }>(
    "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
  );
  return new Set(rows.map((row) => row.migration_name));
}

/**
 * Names of `-- deferred` migrations to leave out of this run. Each records the release that first
 * saw it and is applied only by a run from a different release, so it lands one release after the
 * code that stops reading what it drops. Every API start is a migration run, so a restart of the
 * same release must hold it too: otherwise rolling back one release would meet a dropped column.
 * With no known release, it waits for KRYPTON_APPLY_DEFERRED_MIGRATIONS=1. When supplied,
 * previousMigrations also requires that the last successful deployment contained the migration, so
 * a failed rollout cannot advance it. A database with no applied migrations holds nothing.
 */
export async function heldBackMigrations(
  migrationUrl: string,
  migrationsDir: string,
  options: DeferredMigrationOptions = {},
  previousMigrations?: readonly string[],
): Promise<string[]> {
  const deferred = readdirSync(migrationsDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        readFileSync(path.join(migrationsDir, entry.name, "migration.sql"), "utf8").startsWith(
          DEFERRED_MIGRATION_MARKER,
        ),
    )
    .map((entry) => entry.name);
  if (deferred.length === 0) return [];
  const client = new Client({ connectionString: migrationUrl });
  await client.connect();
  try {
    const done = await appliedMigrations(client);
    if (!done?.size) return [];
    const pending = deferred.filter((name) => !done.has(name));
    if (pending.length === 0) return [];
    await client.query(
      'CREATE TABLE IF NOT EXISTS "_deferred_migrations" (name TEXT PRIMARY KEY, seen_at TIMESTAMPTZ NOT NULL DEFAULT now())',
    );
    // Rows from before releases were recorded have no release: an earlier release saw them.
    await client.query('ALTER TABLE "_deferred_migrations" ADD COLUMN IF NOT EXISTS release TEXT');
    if (options.applyDeferred) return [];
    const release = options.release;
    // With no known release, hold everything and record nothing: a NULL row means "an earlier release".
    if (!release) return [...pending].sort();
    await client.query(
      'INSERT INTO "_deferred_migrations" (name, release) SELECT unnest($1::text[]), $2 ON CONFLICT DO NOTHING',
      [pending, release],
    );
    const { rows: seen } = await client.query<{ name: string; release: string | null }>(
      'SELECT name, release FROM "_deferred_migrations" WHERE name = ANY($1::text[])',
      [pending],
    );
    const held = new Set(seen.filter((row) => row.release === release).map((row) => row.name));
    if (previousMigrations !== undefined) {
      const previous = new Set(previousMigrations);
      for (const name of pending) if (!previous.has(name)) held.add(name);
    }
    return [...held].sort();
  } finally {
    await client.end();
  }
}

async function forgetHeldBack(migrationUrl: string, names: string[]) {
  const client = new Client({ connectionString: migrationUrl });
  await client.connect();
  try {
    await client.query('DELETE FROM "_deferred_migrations" WHERE name = ANY($1)', [names]);
  } finally {
    await client.end();
  }
}

const BUILDS_INDEX_CONCURRENTLY = /\bCONCURRENTLY\b/i;
const SKIPS_EXISTING_INDEX =
  /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS\s+("(?:[^"]|"")+"|[\w$]+)\s+ON\b/i;
const SQL_COMMENTS = /--[^\n]*|\/\*[\s\S]*?\*\//g;
const LOCK_TIMEOUT_MS = 5_000;

// An interrupted build can leave an invalid index. IF NOT EXISTS would skip it and
// Prisma would record the migration as applied, so check before handing it to Prisma.
async function checkExistingIndexes(client: Client, indexes: Map<string, string>) {
  if (!indexes.size) return;
  // Leave unresolved failures to Prisma so it still reports P3009 and the failed migration.
  const { rows } = await client.query<{ migration: string; name: string }>(
    `SELECT migration, name FROM unnest($1::text[], $2::text[]) AS pending(migration, name)
     JOIN pg_index ON indexrelid = to_regclass(name)
     WHERE NOT indisvalid AND NOT EXISTS (
       SELECT 1 FROM _prisma_migrations
       WHERE migration_name = pending.migration AND finished_at IS NULL AND rolled_back_at IS NULL
     )`,
    [[...indexes.keys()], [...indexes.values()]],
  );
  const invalid = rows[0];
  if (invalid) {
    throw new Error(
      `Index ${invalid.name} is invalid. Confirm the build has stopped and repair or drop the index before retrying ${invalid.migration}.`,
    );
  }
}

// Prisma uses one connection setting per invocation. On upgrades keep migration order,
// changing the timeout only at the boundary between ordinary DDL and concurrent builds.
async function migrationBatches(migrationUrl: string, migrationsDir: string, held: string[]) {
  const client = new Client({ connectionString: migrationUrl });
  await client.connect();
  try {
    const done = await appliedMigrations(client);
    const batches: { names: string[]; concurrent: boolean }[] = [];
    const indexes = new Map<string, string>();
    const pending = readdirSync(migrationsDir, { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && !done?.has(entry.name) && !held.includes(entry.name),
      )
      .map((entry) => entry.name)
      .sort();
    for (const name of pending) {
      const sql = readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8");
      const statement = sql.replace(SQL_COMMENTS, " ");
      const concurrent = BUILDS_INDEX_CONCURRENTLY.test(statement);
      const index = SKIPS_EXISTING_INDEX.exec(statement)?.[1];
      if (index) indexes.set(name, index);
      const previous = batches.at(-1);
      // A fresh install has no live traffic to protect. Avoid repeatedly starting Prisma.
      if (previous && (!done?.size || previous.concurrent === concurrent)) {
        previous.names.push(name);
        previous.concurrent ||= concurrent;
      } else batches.push({ names: [name], concurrent });
    }
    if (done) await checkExistingIndexes(client, indexes);
    // Even with nothing pending, let Prisma check the migration history.
    return batches.length ? batches : [{ names: [], concurrent: false }];
  } finally {
    await client.end();
  }
}

/** A migration waiting on a lock queues every later query on that table behind it. */
function withLockTimeout(url: string, ms: number) {
  const parsed = new URL(url);
  const options = [parsed.searchParams.get("options"), `-c lock_timeout=${ms}`];
  parsed.searchParams.set("options", options.filter(Boolean).join(" "));
  return parsed.toString();
}

const LOCK_CONFLICT = /\b(40P01|55P03)\b/;
const UNSAFE_TO_RETRY = /\b(CONCURRENTLY|COMMIT)\b|;\s*\S/i;
const LOCK_RETRY_DELAYS_MS = [2_000, 10_000];

/**
 * Marks the failed migration rolled back when it lost a lock to live traffic (a deadlock or lock
 * timeout) and ran as a single transactional statement. Prisma can send statements separately,
 * so earlier statements may already have committed even without an explicit COMMIT.
 */
async function rollBackLockConflict(migrationUrl: string, migrationsPath: string) {
  const client = new Client({ connectionString: migrationUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{
      id: string;
      migration_name: string;
      logs: string | null;
    }>(
      "SELECT id, migration_name, logs FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL",
    );
    const failed = rows.length === 1 ? rows[0]! : undefined;
    if (!failed || !LOCK_CONFLICT.test(failed.logs ?? "")) return undefined;
    const sql = readFileSync(
      path.join(migrationsPath, failed.migration_name, "migration.sql"),
      "utf8",
    );
    // Ignore line comments only when they cannot close a literal or block comment.
    // Stripping more could hide a real transaction boundary, e.g. SELECT '--'; COMMIT;
    const statement = sql.replace(/--[^\r\n]*/g, (comment) =>
      /['"$]|\*\//.test(comment) ? comment : " ",
    );
    if (UNSAFE_TO_RETRY.test(statement)) return undefined;
    await client.query(
      "UPDATE _prisma_migrations SET rolled_back_at = now() WHERE id = $1 AND finished_at IS NULL AND rolled_back_at IS NULL",
      [failed.id],
    );
    return failed.migration_name;
  } finally {
    await client.end();
  }
}

/**
 * The database package's own Prisma CLI, so no package manager is needed. A worker thread runs
 * it: the desktop app runs migrations in a utility process, which cannot start Node.
 */
function runPrisma(dbPackageDir: string, env: Record<string, string>): Promise<number> {
  const manifest = createRequire(path.join(dbPackageDir, "package.json")).resolve(
    "prisma/package.json",
  );
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(path.dirname(manifest), "build/index.js"), {
      argv: ["migrate", "deploy", "--config", path.join(dbPackageDir, "prisma.config.ts")],
      env: { ...process.env, ...env },
      execArgv: [],
    });
    worker.once("error", reject);
    worker.once("exit", resolve);
  });
}

/**
 * `prisma migrate deploy` from the database package, without the migrations held back this run.
 * A migration gives up on a lock the running release holds after a short wait, instead of stalling
 * live queries behind it, and is retried after a pause.
 */
export async function deployMigrations(input: {
  migrationUrl: string;
  dbPackageDir: string;
  migrationsDir?: string;
  deferred?: DeferredMigrationOptions;
  lockRetryDelaysMs?: number[];
  lockTimeoutMs?: number;
  previousMigrations?: readonly string[];
}) {
  const migrationsDir = input.migrationsDir ?? path.join(input.dbPackageDir, "prisma/migrations");
  const held = await heldBackMigrations(
    input.migrationUrl,
    migrationsDir,
    input.deferred ?? deferredMigrationOptions(),
    input.previousMigrations,
  );
  let staged: string | undefined;
  try {
    const batches = await migrationBatches(input.migrationUrl, migrationsDir, held);
    if (held.length)
      process.stdout.write(`Holding back until the next release: ${held.join(", ")}\n`);
    if (held.length || batches.length > 1) {
      staged = mkdtempSync(path.join(tmpdir(), "krypton-migrations-"));
      const omitted = new Set([...held, ...batches.flatMap((batch) => batch.names)]);
      cpSync(migrationsDir, staged, {
        recursive: true,
        filter: (source) => !omitted.has(path.relative(migrationsDir, source).split(path.sep)[0]!),
      });
    }
    for (const batch of batches) {
      if (staged) {
        for (const name of batch.names)
          cpSync(path.join(migrationsDir, name), path.join(staged, name), { recursive: true });
      }
      const deployUrl = batch.concurrent
        ? input.migrationUrl
        : withLockTimeout(input.migrationUrl, input.lockTimeoutMs ?? LOCK_TIMEOUT_MS);
      await deployBatch(input, staged ?? migrationsDir, deployUrl);
    }
  } catch (error) {
    // A failed run may leave the previous release running, so the hold lasts until a run succeeds.
    if (held.length) await forgetHeldBack(input.migrationUrl, held);
    throw error;
  } finally {
    if (staged) rmSync(staged, { recursive: true, force: true });
  }
}

async function deployBatch(
  input: Parameters<typeof deployMigrations>[0],
  migrationsPath: string,
  deployUrl: string,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      const code = await runPrisma(input.dbPackageDir, {
        DATABASE_MIGRATION_URL: deployUrl,
        KRYPTON_MIGRATIONS_PATH: migrationsPath,
      });
      if (code !== 0) throw new Error(`prisma migrate deploy exited with code ${code}`);
      break;
    } catch (error) {
      const delay = (input.lockRetryDelaysMs ?? LOCK_RETRY_DELAYS_MS)[attempt];
      const retried =
        delay === undefined
          ? undefined
          : await rollBackLockConflict(input.migrationUrl, migrationsPath).catch((checkError) => {
              throw new AggregateError(
                [error, checkError],
                "Migration failed, and checking whether it lost a lock failed too",
              );
            });
      if (!retried) throw error;
      process.stdout.write(`${retried} lost a lock to running queries; retrying\n`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
