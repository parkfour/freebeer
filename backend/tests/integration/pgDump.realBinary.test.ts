// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { realPgDump, realPgRestore } from "../../src/backup/pgDump.js";

/**
 * realPgDump/realPgRestore (pgDump.ts) — the actual pg_dump/pg_restore
 * invocations used in production — have never been exercised against a
 * real binary anywhere in this codebase, not even in CI: every other
 * backup test injects a fake DumpRunner/RestoreRunner. The production
 * Docker image installs postgresql16-client, so this works where it's
 * actually deployed; this test is what proves it, rather than just
 * asserting it by reading the Dockerfile.
 *
 * Runs against a throwaway database — CREATE DATABASE/DROP DATABASE — not
 * the shared freebeer_test database every other integration test file
 * depends on. A real restore is a whole-database operation; touching the
 * shared DB here would corrupt state for other test files in the same
 * run. Deliberately a minimal hand-created table, not the app's full
 * Prisma schema — this verifies the pg_dump/pg_restore *mechanism* and
 * this repo's exact CLI invocation of it (pgDump.ts), not the schema,
 * which is already covered elsewhere.
 *
 * Skips gracefully (not a hard failure) when pg_dump isn't on PATH, or
 * when its major version doesn't match the target server's — verified
 * 2026-09-01 that a newer client (e.g. the generic "postgresql-client"
 * apt package, which pulls the latest major by default) dumps a
 * session-config SET line the server doesn't recognize, failing
 * pg_restore with a confusing error deep inside the test rather than a
 * clear "wrong version" message up front. CI installs the exact matching
 * major (.gitea/workflows/ci.yaml, postgresql-client-16) so this always
 * runs for real there, same as production's postgresql16-client.
 */

const execFileAsync = promisify(execFile);

// Derived from DATABASE_URL (same env every other integration test file
// relies on, via .env.test locally / the CI workflow's postgres service)
// rather than a hardcoded host+port — those differ by environment
// (localhost:5433 locally, the "postgres" service hostname in CI), and
// getting this wrong here would silently run against the wrong Postgres
// instance rather than fail loudly.
function withDatabase(baseUrl: string, database: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  url.searchParams.delete("schema"); // Prisma-only routing hint plain psql doesn't understand
  return url.toString();
}

const baseDatabaseUrl = process.env.DATABASE_URL;
if (!baseDatabaseUrl) {
  throw new Error("DATABASE_URL must be set (via .env.test / tests/setup.ts) to run pgDump.realBinary.test.ts.");
}

const dbName = `freebeer_backup_verify_${randomUUID().replace(/-/g, "_")}`;
// "postgres" is Postgres's own always-present maintenance database — safe
// to connect to for CREATE/DROP DATABASE regardless of what the app's
// own database is actually named in a given environment.
const ADMIN_DATABASE_URL = withDatabase(baseDatabaseUrl, "postgres");
const throwawayDatabaseUrl = withDatabase(baseDatabaseUrl, dbName);
// realPgDump/realPgRestore ARE given the real app's exact DATABASE_URL
// shape, schema param included — this is what proves toLibpqUrl's fix
// actually handles it, not just clean URLs no real .env ever has.
const throwawayDatabaseUrlWithSchemaParam = `${throwawayDatabaseUrl}?schema=public`;

async function psql(databaseUrl: string, sql: string): Promise<void> {
  await execFileAsync("psql", [databaseUrl, "-v", "ON_ERROR_STOP=1", "-c", sql]);
}

async function psqlValue(databaseUrl: string, sql: string): Promise<string> {
  const { stdout } = await execFileAsync("psql", [databaseUrl, "-tAc", sql]);
  return stdout.trim();
}

/**
 * Returns why this test can't run for real, or null if it can — a
 * mismatched client major (not just "missing") produces a confusing
 * failure deep inside pg_restore rather than a clear skip reason, so
 * this checks both up front.
 */
async function unavailableReason(): Promise<string | null> {
  let clientVersionOutput: string;
  try {
    clientVersionOutput = (await execFileAsync("pg_dump", ["--version"])).stdout;
  } catch {
    return "pg_dump is not on PATH. Install postgresql-client to run this locally.";
  }
  const clientMajor = /PostgreSQL\)\s*(\d+)/.exec(clientVersionOutput)?.[1];

  let serverVersionNum: string;
  try {
    serverVersionNum = await psqlValue(ADMIN_DATABASE_URL, "SHOW server_version_num");
  } catch {
    return `pg_dump found (client major ${clientMajor ?? "unknown"}), but couldn't reach the Postgres server at ${ADMIN_DATABASE_URL} to compare versions.`;
  }
  const serverMajor = serverVersionNum.slice(0, serverVersionNum.length - 4); // e.g. "160005" -> "16"

  if (clientMajor && clientMajor !== serverMajor) {
    return `pg_dump major version (${clientMajor}) doesn't match the Postgres server (${serverMajor}) — a client/server mismatch produces confusing, unrelated pg_restore errors. Install postgresql-client-${serverMajor} to run this locally (matches production's postgresql${serverMajor}-client).`;
  }
  return null;
}

const skipReason = await unavailableReason();
if (skipReason) {
  console.warn(`[pgDump.realBinary.test.ts] Skipping: ${skipReason}`);
}

describe.skipIf(!!skipReason)("realPgDump/realPgRestore against a real Postgres binary", () => {
  let dumpDir: string;
  let dumpPath: string;

  beforeAll(async () => {
    dumpDir = await mkdtemp(path.join(tmpdir(), "freebeer-pgdump-verify-"));
    dumpPath = path.join(dumpDir, "verify.dump");

    await psql(ADMIN_DATABASE_URL, `CREATE DATABASE ${dbName}`);
    await psql(throwawayDatabaseUrl, "CREATE TABLE marker (id serial primary key, value text NOT NULL)");
    await psql(throwawayDatabaseUrl, "INSERT INTO marker (value) VALUES ('original-a'), ('original-b')");
  });

  afterAll(async () => {
    await rm(dumpDir, { recursive: true, force: true });
    await psql(ADMIN_DATABASE_URL, `DROP DATABASE IF EXISTS ${dbName}`);
  });

  it("dumps and restores real data via the exact runner functions this codebase's backup subsystem uses, against DATABASE_URL's real ?schema=public shape", async () => {
    await realPgDump({ databaseUrl: throwawayDatabaseUrlWithSchemaParam, outputPath: dumpPath });

    // Simulate the database changing after the backup was taken — this is
    // exactly the scenario a restore is meant to undo.
    await psql(throwawayDatabaseUrl, "UPDATE marker SET value = 'mutated' WHERE value = 'original-a'");
    await psql(throwawayDatabaseUrl, "DELETE FROM marker WHERE value = 'original-b'");
    await psql(throwawayDatabaseUrl, "INSERT INTO marker (value) VALUES ('should-not-survive-restore')");

    await realPgRestore({ databaseUrl: throwawayDatabaseUrlWithSchemaParam, inputPath: dumpPath });

    const values = (await psqlValue(throwawayDatabaseUrl, "SELECT value FROM marker ORDER BY id")).split("\n");
    expect(values).toEqual(["original-a", "original-b"]);
  });
});
