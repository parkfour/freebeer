// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { createApp } from "../../src/app.js";

const prisma = new PrismaClient();
const app = createApp();

describe("Milestone 2: concurrent ordering race condition", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("never lets concurrent pours drive a tap's remaining_oz below zero", async () => {
    // A keg with exactly enough volume for 5 pints (16oz each = 80oz).
    const tap = await prisma.tap.create({
      data: {
        tapNumber: 9101,
        beerName: "Contested Keg",
        style: "Test",
        abv: 5,
        kegCapacityOz: 80,
        remainingOz: 80,
      },
    });
    const item = await prisma.item.create({
      data: { name: "Contested Keg", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
    });
    const pint = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
    });
    const tab = await prisma.tab.create({ data: { tabName: "Race Tab", status: "OPEN" } });

    // 10 concurrent "devices" each try to pour a 16oz pint from a keg that only holds 5.
    const attempts = Array.from({ length: 10 }, () =>
      request(app)
        .post(`/api/tabs/${tab.id}/order-items`)
        .send({ variantIds: [pint.id] })
    );
    const results = await Promise.all(attempts);

    const successes = results.filter((r) => r.status === 201);
    const failures = results.filter((r) => r.status === 409);

    expect(successes).toHaveLength(5);
    expect(failures).toHaveLength(5);

    const finalTap = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(finalTap.remainingOz).toBe(0);
    expect(finalTap.remainingOz).toBeGreaterThanOrEqual(0);

    const orderItemCount = await prisma.orderItem.count({ where: { tabId: tab.id } });
    expect(orderItemCount).toBe(5);
  });
});
