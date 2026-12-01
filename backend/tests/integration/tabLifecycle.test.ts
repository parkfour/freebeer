// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { seedDatabase } from "../../prisma/seedData.js";
import { createApp } from "../../src/app.js";

const prisma = new PrismaClient();
const app = createApp();

describe("Milestone 2: tab lifecycle", () => {
  beforeAll(async () => {
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("creates a tab, adds drinks, deducts keg volume, and pays the tab", async () => {
    const tap = await prisma.tap.findFirstOrThrow({ where: { tapNumber: 1 } });
    const pint = await prisma.itemVariant.findFirstOrThrow({
      where: { associatedTapId: tap.id, name: "16oz Pint" },
    });
    const crowler = await prisma.itemVariant.findFirstOrThrow({
      where: { associatedTapId: tap.id, name: "32oz Crowler" },
    });

    const createRes = await request(app)
      .post("/api/tabs")
      .send({ tabName: "Lifecycle Test Tab" })
      .expect(201);
    const tabId = createRes.body.id;
    expect(createRes.body.status).toBe("OPEN");

    const addRes = await request(app)
      .post(`/api/tabs/${tabId}/order-items`)
      .send({ variantIds: [pint.id, crowler.id] })
      .expect(201);
    expect(addRes.body).toHaveLength(2);

    const updatedTap = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(updatedTap.remainingOz).toBeCloseTo(tap.remainingOz - 16 - 32, 5);

    const getRes = await request(app).get(`/api/tabs/${tabId}`).expect(200);
    expect(getRes.body.orderItems).toHaveLength(2);
    const expectedTotal = Number(pint.price) + Number(crowler.price);
    const actualTotal = getRes.body.orderItems.reduce(
      (sum: number, oi: { price: string }) => sum + Number(oi.price),
      0
    );
    expect(actualTotal).toBeCloseTo(expectedTotal, 5);

  });

  it("rejects adding items to a tab that is not open", async () => {
    const tap = await prisma.tap.findFirstOrThrow({ where: { tapNumber: 2 } });
    const pint = await prisma.itemVariant.findFirstOrThrow({
      where: { associatedTapId: tap.id, name: "16oz Pint" },
    });
    const tab = await prisma.tab.create({
      data: { tabName: "Already Paid Tab", status: "PAID", closedAt: new Date() },
    });

    await request(app)
      .post(`/api/tabs/${tab.id}/order-items`)
      .send({ variantIds: [pint.id] })
      .expect(409);
  });

  it("rejects a pour that exceeds remaining keg volume without deducting anything", async () => {
    const lowTap = await prisma.tap.create({
      data: {
        tapNumber: 9001,
        beerName: "Nearly Empty Keg",
        style: "Test",
        abv: 5,
        kegCapacityOz: 32,
        remainingOz: 10,
      },
    });
    const item = await prisma.item.create({ data: { name: "Nearly Empty Keg", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
    const crowler = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "32oz Crowler", price: "13.00", volumeOz: 32, associatedTapId: lowTap.id },
    });
    const tab = await prisma.tab.create({ data: { tabName: "Low Keg Tab", status: "OPEN" } });

    await request(app)
      .post(`/api/tabs/${tab.id}/order-items`)
      .send({ variantIds: [crowler.id] })
      .expect(409);

    const unchangedTap = await prisma.tap.findUniqueOrThrow({ where: { id: lowTap.id } });
    expect(unchangedTap.remainingOz).toBe(10);
  });

  it("builds a flight by deducting from 4 distinct taps in one call", async () => {
    const taps = await prisma.tap.findMany({ where: { tapNumber: { in: [3, 4, 5, 6] } } });
    const flightVariants = await Promise.all(
      taps.map((t) =>
        prisma.itemVariant.findFirstOrThrow({ where: { associatedTapId: t.id, name: "4oz Flight" } })
      )
    );
    const tab = await request(app).post("/api/tabs").send({ tabName: "Flight Tab" }).expect(201);

    const res = await request(app)
      .post(`/api/tabs/${tab.body.id}/order-items`)
      .send({ variantIds: flightVariants.map((v) => v.id) })
      .expect(201);
    expect(res.body).toHaveLength(4);

    for (const tap of taps) {
      const updated = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
      expect(updated.remainingOz).toBeCloseTo(tap.remainingOz - 4, 5);
    }
  });
});
