// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { PrismaClient } from "@prisma/client";
import { clearSeededData, seedDatabase } from "./seedData.js";

const prisma = new PrismaClient();

// `npm run db:seed` in development; `./install.sh sample-data [remove]` on a
// real install, which passes --live-install. Both wipe every tab with its
// payments, so on a real install it refuses once any payment wasn't
// practice (PaymentTransaction.practice).
const args = process.argv.slice(2);

async function main() {
  if (args.includes("--live-install")) {
    const realPayments = await prisma.paymentTransaction.count({ where: { practice: false } });
    if (realPayments > 0) {
      throw new Error(
        `This install has taken ${realPayments} real payment(s). The sample data would delete those tabs and their payments, so nothing was changed.`
      );
    }
  }
  if (args.includes("--clear")) {
    await clearSeededData(prisma);
    console.log("Taps, menu items and tabs cleared.");
  } else {
    await seedDatabase(prisma);
    console.log("Seed complete.");
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
