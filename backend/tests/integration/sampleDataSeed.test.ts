// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const prisma = new PrismaClient();

afterAll(async () => {
  await prisma.$disconnect();
});

// `./install.sh sample-data` runs prisma/seed.ts with --live-install, which
// wipes every tab with its payments, so it must refuse once a payment that
// wasn't practice exists.
describe("seed.ts --live-install", () => {
  it("refuses, changing nothing, once a real payment exists", async () => {
    const tab = await prisma.tab.create({ data: { tabName: `Real sale ${randomUUID()}` } });
    await prisma.paymentTransaction.create({
      data: { tabId: tab.id, idempotencyKey: randomUUID(), providerId: "STRIPE", state: "CAPTURED", amount: "12.00" },
    });

    let stderr = "";
    try {
      execFileSync("npx", ["tsx", "prisma/seed.ts", "--live-install", "--clear"], { env: process.env, stdio: "pipe" });
    } catch (err) {
      stderr = String((err as { stderr?: Buffer }).stderr);
    }

    expect(stderr).toMatch(/real payment/);
    expect(await prisma.tab.findUnique({ where: { id: tab.id } })).not.toBeNull();
    await prisma.tab.delete({ where: { id: tab.id } });
  });
});
