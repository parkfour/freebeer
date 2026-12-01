// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { seedDatabase, BEERS, MERCH, FOOD, TABS } from "../../prisma/seedData.js";

const prisma = new PrismaClient();

describe("Milestone 1: seed script", () => {
  beforeAll(async () => {
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("seeds exactly 12 taps with varying keg capacities", async () => {
    const taps = await prisma.tap.findMany({ orderBy: { tapNumber: "asc" } });
    expect(taps).toHaveLength(BEERS.length);
    const capacities = new Set(taps.map((t) => t.kegCapacityOz));
    expect(capacities.size).toBeGreaterThan(1);
    for (const tap of taps) {
      expect(tap.remainingOz).toBeGreaterThanOrEqual(0);
      expect(tap.remainingOz).toBeLessThanOrEqual(tap.kegCapacityOz);
      expect(tap.active).toBe(true);
    }
  });

  it("creates Flight/Pint/Crowler variants for every draft beer, each linked to its tap", async () => {
    const draftItems = await prisma.item.findMany({
      where: { category: "DRAFT" },
      include: { variants: true },
    });
    expect(draftItems).toHaveLength(BEERS.length);

    for (const item of draftItems) {
      const variantNames = item.variants.map((v) => v.name).sort();
      expect(variantNames).toEqual(["16oz Pint", "32oz Crowler", "4oz Flight"]);
      for (const variant of item.variants) {
        expect(variant.associatedTapId).not.toBeNull();
        expect(Number(variant.price)).toBeGreaterThan(0);
      }
    }
  });

  it("seeds merch items with no volume and no associated tap", async () => {
    const merchVariants = await prisma.itemVariant.findMany({
      where: { item: { category: "MERCH" } },
    });
    expect(merchVariants).toHaveLength(MERCH.length);
    for (const v of merchVariants) {
      expect(v.volumeOz).toBeNull();
      expect(v.associatedTapId).toBeNull();
    }
  });

  it("seeds one Regular variant per food item, with no volume and no associated tap", async () => {
    const foodItems = await prisma.item.findMany({
      where: { category: "FOOD" },
      include: { variants: true },
    });
    expect(foodItems).toHaveLength(FOOD.length);
    for (const item of foodItems) {
      expect(item.variants).toHaveLength(1);
      const [variant] = item.variants;
      expect(variant.name).toBe("Regular");
      expect(variant.volumeOz).toBeNull();
      expect(variant.associatedTapId).toBeNull();
      expect(Number(variant.price)).toBeGreaterThan(0);
    }
  });

  it("seeds 3 open tabs", async () => {
    const tabs = await prisma.tab.findMany();
    expect(tabs).toHaveLength(TABS.length);
    for (const tab of tabs) {
      expect(tab.status).toBe("OPEN");
      expect(tab.closedAt).toBeNull();
    }
  });

  it("is idempotent when re-run", async () => {
    await seedDatabase(prisma);
    const taps = await prisma.tap.findMany();
    const tabs = await prisma.tab.findMany();
    expect(taps).toHaveLength(BEERS.length);
    expect(tabs).toHaveLength(TABS.length);
  });
});
