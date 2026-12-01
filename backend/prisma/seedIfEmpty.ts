// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { PrismaClient } from "@prisma/client";
import { seedDatabase } from "./seedData.js";
import { isDemoMode } from "../src/lib/demoMode.js";

const prisma = new PrismaClient();

/**
 * Run on every container boot (after `prisma migrate deploy`). Only the
 * public demo (DEMO_MODE) seeds itself: a real taproom starts blank, and
 * loads the sample brewery on purpose with `./install.sh sample-data`
 * (prisma/seed.ts) if it wants something to practice on. Seeding is
 * destructive — it wipes and recreates taps/items/tabs — so it must never
 * run against a database that already has real operational data (open
 * tabs, current keg levels) or a power-loss restart would erase the
 * taproom's live state. Only an empty, first-boot database gets seeded.
 */
async function main() {
  if (!isDemoMode()) {
    console.log("[seed] Not the demo — starting blank (./install.sh sample-data loads the sample brewery).");
    return;
  }
  const tapCount = await prisma.tap.count();
  if (tapCount > 0) {
    console.log(`[seed] Database already has ${tapCount} taps — skipping (this is expected on restarts).`);
    return;
  }

  console.log("[seed] Empty database detected — seeding initial demo data...");
  await seedDatabase(prisma);
  console.log("[seed] Done.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
