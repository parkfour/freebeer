// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { DumpRunner, RestoreRunner } from "./BackupService.js";

const execFileAsync = promisify(execFile);

/**
 * Strips connection-string parameters Prisma's own client understands
 * but plain libpq tools don't. Verified 2026-09-01 against a real
 * pg_dump binary: this app's DATABASE_URL always carries `?schema=public`
 * (every .env/.env.prod in this repo does), and `pg_dump`/`pg_restore`
 * reject that outright — "invalid URI query parameter: schema" — meaning
 * the real backup subsystem, before this fix, would have failed on its
 * very first real invocation in production, never having actually
 * produced a usable dump at all. `schema` is a Prisma-side routing hint,
 * not something pg_dump needs (it dumps every schema in the database by
 * default) — dropping it changes nothing about what gets backed up.
 */
function toLibpqUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.delete("schema");
  return url.toString();
}

/**
 * Real `pg_dump`/`pg_restore` invocations, used in production. Arguments
 * are always passed as an array to `execFile` (never `exec`/a shell
 * string) — this is what actually prevents shell injection via a
 * database URL or file path containing shell metacharacters, not just a
 * convention.
 *
 * Verified 2026-09-01 against a real pg_dump/pg_restore install (see
 * tests/integration/pgDump.realBinary.test.ts) — the only part of the
 * backup subsystem that was, before that test existed, never covered by
 * anything but an injected fake runner.
 */
export const realPgDump: DumpRunner = async ({ databaseUrl, outputPath }) => {
  await execFileAsync("pg_dump", ["--format=custom", `--file=${outputPath}`, toLibpqUrl(databaseUrl)]);
};

export const realPgRestore: RestoreRunner = async ({ databaseUrl, inputPath }) => {
  await execFileAsync("pg_restore", ["--clean", "--if-exists", `--dbname=${toLibpqUrl(databaseUrl)}`, inputPath]);
};
