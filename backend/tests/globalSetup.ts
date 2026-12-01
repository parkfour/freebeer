// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "dotenv";

// Brings the test database up to the current schema before any test file
// runs. Without this, a local test DB left behind by a new migration fails
// dozens of files with "table does not exist" (P2021), which reads like a
// code bug. CI already runs the same deploy; here it's a fast no-op.
export default function setup(): void {
  const backendDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const { parsed } = config({ path: path.join(backendDir, ".env.test"), quiet: true, processEnv: {} });
  execFileSync("npx", ["prisma", "migrate", "deploy"], {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: parsed?.DATABASE_URL ?? process.env.DATABASE_URL },
    stdio: "pipe",
  });
}
