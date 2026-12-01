// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { addOrderItemsToTab, voidTab, TabNotFoundError } from "../../src/services/orderService.js";

const prisma = new PrismaClient();

// Randomized to avoid colliding with fixture taps created by other test
// files sharing the same persistent test-database container.
const tapNumber = 60000 + Math.floor(Math.random() * 20000);

async function createTapAndVariant(remainingOz = 500) {
  const tap = await prisma.tap.create({
    data: {
      tapNumber: tapNumber + Math.floor(Math.random() * 20000),
      beerName: `Void Test Keg ${randomUUID()}`,
      style: "Test",
      abv: 5,
      kegCapacityOz: 500,
      remainingOz,
      active: true,
    },
  });
  const item = await prisma.item.create({
    data: { name: `Void Test Beer ${randomUUID()}`, category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
  });
  const variant = await prisma.itemVariant.create({
    data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
  });
  return { tap, variant };
}

async function openTab(): Promise<string> {
  const tab = await prisma.tab.create({ data: { tabName: `Void Test Tab ${randomUUID()}`, status: "OPEN" } });
  return tab.id;
}

describe("orderService.addOrderItemsToTab", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Regression test: the object returned here is exactly what the client
  // appends to its running bill (POST /order-items' response, and the
  // socket event both bartender-added and guest-order-approved items
  // broadcast over) — see orderService.ts's addOrderItemsToTab doc
  // comment. Its variant.item include previously omitted taxCategory,
  // so billing.ts's computeTax degraded newly-added items to $0 tax
  // (silently, by design — see computeTax's doc comment) until the tab
  // was refetched some other way with the full include.
  it("includes the item's tax category on the returned order item, not just variant/associatedTap", async () => {
    const { variant } = await createTapAndVariant(500);
    const tabId = await openTab();

    const [orderItem] = await addOrderItemsToTab(tabId, [variant.id]);

    expect(orderItem.variant.item.taxCategory).toBeTruthy();
    expect(orderItem.variant.item.taxCategory.taxes.map((t) => Number(t.amount))).toEqual([8]);
  });
});

describe("orderService.voidTab", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("closes the tab without restoring volume when restoreVolume is false", async () => {
    const { tap, variant } = await createTapAndVariant(500);
    const tabId = await openTab();
    await addOrderItemsToTab(tabId, [variant.id]);

    const tapAfterPour = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(tapAfterPour.remainingOz).toBe(484);

    const closed = await voidTab(tabId, false);
    expect(closed.status).toBe("CLOSED");
    expect(closed.closedAt).not.toBeNull();

    const tapAfterVoid = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(tapAfterVoid.remainingOz).toBe(484); // untouched — the charge is forgiven, not the pour
  });

  it("restores the deducted volume to the tap when restoreVolume is true", async () => {
    const { tap, variant } = await createTapAndVariant(500);
    const tabId = await openTab();
    await addOrderItemsToTab(tabId, [variant.id]);

    const closed = await voidTab(tabId, true);
    expect(closed.status).toBe("CLOSED");

    const tapAfterVoid = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(tapAfterVoid.remainingOz).toBe(500); // fully restored
  });

  it("clamps a restore to kegCapacityOz rather than reporting more beer than the keg can hold", async () => {
    // Simulates a tap whose remainingOz was already topped up (e.g. a keg
    // swap) after the pour that's now being voided — the restore must not
    // push it past physical capacity.
    const { tap, variant } = await createTapAndVariant(500);
    const tabId = await openTab();
    await addOrderItemsToTab(tabId, [variant.id]); // remainingOz now 484
    await prisma.tap.update({ where: { id: tap.id }, data: { remainingOz: 500 } }); // swapped to a fresh keg

    await voidTab(tabId, true);

    const tapAfterVoid = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(tapAfterVoid.remainingOz).toBe(500); // clamped, not 516
  });

  it("restores volume across multiple order items on the same tab", async () => {
    const { tap, variant } = await createTapAndVariant(500);
    const tabId = await openTab();
    await addOrderItemsToTab(tabId, [variant.id, variant.id]); // two pints, remainingOz now 468

    await voidTab(tabId, true);

    const tapAfterVoid = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(tapAfterVoid.remainingOz).toBe(500);
  });

  it("closes a tab with no order items cleanly regardless of restoreVolume", async () => {
    const tabId = await openTab();
    const closed = await voidTab(tabId, true);
    expect(closed.status).toBe("CLOSED");
  });

  it("throws TabNotFoundError for an unknown tab", async () => {
    await expect(voidTab(randomUUID(), false)).rejects.toThrow(TabNotFoundError);
  });
});
