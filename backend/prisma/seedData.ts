// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PrismaClient } from "@prisma/client";
import { ItemCategory, PourSizeType } from "../src/lib/prismaEnums.js";

export interface BeerSeed {
  tapNumber: number;
  beerName: string;
  style: string;
  abv: number;
  kegCapacityOz: number;
  remainingOz: number;
}

// Empty-keg (tare) weight by size, used to derive remaining_oz from scale
// readings: a standard half-barrel (1984 fl oz) steel keg weighs ~30 lbs
// empty, a quarter-barrel (992 fl oz) ~25 lbs.
export function tareWeightForCapacity(kegCapacityOz: number): number {
  return kegCapacityOz >= 1984 ? 30 : 25;
}

export const BEERS: BeerSeed[] = [
  { tapNumber: 1, beerName: "Foggy Ridge Haze", style: "New England IPA", abv: 6.8, kegCapacityOz: 1984, remainingOz: 1984 },
  { tapNumber: 2, beerName: "Cinder Block Stout", style: "Oatmeal Stout", abv: 5.4, kegCapacityOz: 1984, remainingOz: 1500 },
  { tapNumber: 3, beerName: "Parkside Pilsner", style: "German Pilsner", abv: 4.9, kegCapacityOz: 1984, remainingOz: 1984 },
  { tapNumber: 4, beerName: "Rustbelt Amber", style: "American Amber Ale", abv: 5.6, kegCapacityOz: 1984, remainingOz: 900 },
  { tapNumber: 5, beerName: "Switchyard Wheat", style: "American Wheat", abv: 5.0, kegCapacityOz: 1984, remainingOz: 1984 },
  { tapNumber: 6, beerName: "Overpass Double IPA", style: "Double IPA", abv: 8.2, kegCapacityOz: 1984, remainingOz: 620 },
  { tapNumber: 7, beerName: "Millrace Saison", style: "Saison", abv: 6.0, kegCapacityOz: 1984, remainingOz: 1984 },
  { tapNumber: 8, beerName: "Backlot Brown", style: "American Brown Ale", abv: 5.8, kegCapacityOz: 1984, remainingOz: 1200 },
  { tapNumber: 9, beerName: "Loading Dock Lager", style: "Helles Lager", abv: 4.7, kegCapacityOz: 1984, remainingOz: 1984 },
  { tapNumber: 10, beerName: "Tin Roof Sour", style: "Berliner Weisse", abv: 4.2, kegCapacityOz: 1984, remainingOz: 300 },
  { tapNumber: 11, beerName: "Grain Silo Barleywine", style: "Barleywine", abv: 10.5, kegCapacityOz: 992, remainingOz: 992 },
  { tapNumber: 12, beerName: "Depot Street Porter", style: "Robust Porter", abv: 6.1, kegCapacityOz: 1984, remainingOz: 1984 },
];

export const POUR_SIZES = [
  { suffix: "4oz Flight", volumeOz: 4, priceForAbvBase: 2.5, pourSizeType: PourSizeType.FLIGHT },
  { suffix: "16oz Pint", volumeOz: 16, priceForAbvBase: 7, pourSizeType: PourSizeType.FULL_POUR },
  { suffix: "32oz Crowler", volumeOz: 32, priceForAbvBase: 13, pourSizeType: PourSizeType.CROWLER },
];

export const MERCH = [
  { name: "Freebeer Pint Glass", price: 12 },
  { name: "Freebeer Taproom T-Shirt", price: 22 },
  { name: "Freebeer Snapback Hat", price: 18 },
  { name: "Freebeer Bottle Opener Keychain", price: 8 },
];

// One Item per dish (each with a single "Regular" variant), not the
// MERCH one-item-many-variants shape above — matches how kitchen
// ticket routing already expects FOOD items (see
// backend/tests/integration/kitchen.test.ts's createFoodVariant).
export const FOOD = [
  { name: "Soft Pretzel & Beer Cheese", price: 9 },
  { name: "Loaded Nachos", price: 12 },
  { name: "Bratwurst Plate", price: 11 },
  { name: "Taproom Pizza", price: 14 },
];

// Table numbers stay clear of 1-4: those are the public demo's guest tables
// (scripts/demo-floor-plan.sql), and a seeded open tab there would be
// joined by every demo visitor sent to that table.
export const TABS = [
  { tabName: "Smith Party of 4", status: "OPEN" as const, tableNumber: 8 },
  { tabName: "Bar Seat 3", status: "OPEN" as const, tableNumber: null },
  { tabName: "Johnson Table 12", status: "OPEN" as const, tableNumber: 12 },
];

/** Deletes every tap, menu item and tab (payments go with their tabs) — what seeding replaces. */
export async function clearSeededData(prisma: PrismaClient) {
  // guest_order_requests references tabs, item_variants, AND order_items,
  // so it must be cleared before any of those.
  await prisma.guestOrderRequest.deleteMany();
  await prisma.printJob.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.itemVariant.deleteMany();
  await prisma.tab.deleteMany();
  await prisma.item.deleteMany();
  await prisma.tap.deleteMany();
}

export async function seedDatabase(prisma: PrismaClient) {
  await clearSeededData(prisma);

  // Always exists — the tax_categories migration seeds exactly one
  // default row (see TaxCategory's schema doc comment).
  const { id: defaultTaxCategoryId } = await prisma.taxCategory.findFirstOrThrow({ where: { isDefault: true } });

  for (const beer of BEERS) {
    const tap = await prisma.tap.create({
      data: {
        tapNumber: beer.tapNumber,
        beerName: beer.beerName,
        style: beer.style,
        abv: beer.abv,
        kegCapacityOz: beer.kegCapacityOz,
        remainingOz: beer.remainingOz,
        tareWeightLbs: tareWeightForCapacity(beer.kegCapacityOz),
        active: true,
      },
    });

    const item = await prisma.item.create({
      data: {
        name: beer.beerName,
        category: ItemCategory.DRAFT,
        active: true,
        taxCategoryId: defaultTaxCategoryId,
      },
    });

    for (const pour of POUR_SIZES) {
      const price = (pour.priceForAbvBase + beer.abv * 0.15).toFixed(2);
      await prisma.itemVariant.create({
        data: {
          itemId: item.id,
          name: pour.suffix,
          price,
          volumeOz: pour.volumeOz,
          associatedTapId: tap.id,
          pourSizeType: pour.pourSizeType,
        },
      });
    }
  }

  const merchItem = await prisma.item.create({
    data: { name: "Merch", category: ItemCategory.MERCH, active: true, taxCategoryId: defaultTaxCategoryId },
  });
  for (const m of MERCH) {
    await prisma.itemVariant.create({
      data: {
        itemId: merchItem.id,
        name: m.name,
        price: m.price.toFixed(2),
        volumeOz: null,
        associatedTapId: null,
      },
    });
  }

  for (const f of FOOD) {
    const item = await prisma.item.create({
      data: { name: f.name, category: ItemCategory.FOOD, active: true, taxCategoryId: defaultTaxCategoryId },
    });
    await prisma.itemVariant.create({
      data: { itemId: item.id, name: "Regular", price: f.price.toFixed(2), volumeOz: null, associatedTapId: null },
    });
  }

  await prisma.tab.createMany({ data: TABS });
}
