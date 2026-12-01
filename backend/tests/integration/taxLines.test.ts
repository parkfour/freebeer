// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/lib/prisma.js";

const app = createApp();
const suffix = randomUUID();
let tabId: string;
let sessionId: string;

// A category charging three taxes the way a real venue might: a state
// percentage, a flat per-item levy, and a compound city tax on top.
beforeAll(async () => {
  await prisma.cashDrawerSession.updateMany({ where: { status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });
  const category = await prisma.taxCategory.create({
    data: {
      name: `Multi-tax ${suffix}`,
      taxes: {
        create: [
          { name: `State ${suffix}`, amount: "6.25", sortOrder: 1 },
          { name: `Levy ${suffix}`, kind: "FLAT_PER_ITEM", amount: "0.10", sortOrder: 2 },
          { name: `City ${suffix}`, amount: 1, sortOrder: 3, compound: true },
        ],
      },
    },
  });
  const item = await prisma.item.create({ data: { name: `Multi-tax Beer ${suffix}`, category: "DRAFT", taxCategoryId: category.id } });
  const variant = await prisma.itemVariant.create({ data: { itemId: item.id, name: "Pint", price: "10.00" } });
  const tab = await prisma.tab.create({ data: { tabName: `Multi-tax Tab ${suffix}` } });
  tabId = tab.id;
  await prisma.orderItem.createMany({
    data: [
      { tabId, variantId: variant.id, price: "10.00", volumeOzDeducted: 0 },
      { tabId, variantId: variant.id, price: "10.00", volumeOzDeducted: 0 },
    ],
  });
  sessionId = (await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 0 }).expect(201)).body.id;
});

afterAll(async () => {
  await request(app).patch(`/api/cash-drawer/sessions/${sessionId}/close`).send({ countedAmount: 0 });
  await prisma.tab.deleteMany({ where: { id: tabId } });
  await prisma.item.deleteMany({ where: { name: `Multi-tax Beer ${suffix}` } });
  await prisma.taxCategory.deleteMany({ where: { name: `Multi-tax ${suffix}` } });
  await prisma.tax.deleteMany({ where: { name: { endsWith: suffix } } });
});

describe("a checkout with several taxes", () => {
  it("charges each tax and stores one snapshot line per tax", async () => {
    // Per $10 pint: state 0.625, levy 0.10, city 1% of (10 + 0.625 + 0.10) = 0.10725.
    // Two pints, then per-line rounding: state 1.25, levy 0.20, city 0.21.
    const res = await request(app)
      .post(`/api/tabs/${tabId}/cash-checkout`)
      .set("Idempotency-Key", randomUUID())
      .send({ amountTendered: 100, tip: 0 })
      .expect(200);

    const txn = await prisma.paymentTransaction.findUniqueOrThrow({
      where: { id: res.body.transaction.id },
      include: { taxLines: { orderBy: { name: "asc" } } },
    });
    expect(txn.taxLines.map((l) => [l.name.replace(` ${suffix}`, ""), l.kind, Number(l.amount)])).toEqual([
      ["City", "PERCENT", 0.21],
      ["Levy", "FLAT_PER_ITEM", 0.2],
      ["State", "PERCENT", 1.25],
    ]);
    expect(Number(txn.taxAmount)).toBe(1.66);
    expect(Number(txn.amount)).toBe(21.66);
  });
});
