// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { computeSubtotal, computeTax, computeDeposit, computeTotal, fluidLevelStatus } from "./billing";
import type { OrderItem } from "../types";

function orderItem(price: string, ratePercent = 8): OrderItem {
  return {
    id: crypto.randomUUID(),
    tabId: "tab-1",
    variantId: "variant-1",
    price,
    volumeOzDeducted: 16,
    createdAt: new Date().toISOString(),
    variant: {
      id: "variant-1",
      itemId: "item-1",
      name: "16oz Pint",
      price,
      volumeOz: 16,
      associatedTapId: null,
      item: {
        id: "item-1",
        name: "Test Item",
        category: "DRAFT",
        active: true,
        taxCategoryId: "tax-cat-1",
        taxCategory: { id: "tax-cat-1", name: "Standard", isDefault: true, taxes: ratePercent ? [{ id: `tax-${ratePercent}`, name: "Sales tax", kind: "PERCENT" as const, amount: String(ratePercent), compound: false, sortOrder: 0, active: true }] : [] },
        variants: [],
      },
    },
  };
}

function canBottleItem(price: string, ratePercent = 0): OrderItem {
  return {
    id: crypto.randomUUID(),
    tabId: "tab-1",
    variantId: "variant-can",
    price,
    volumeOzDeducted: 0,
    createdAt: new Date().toISOString(),
    variant: {
      id: "variant-can",
      itemId: "item-can",
      name: "12oz Can",
      price,
      volumeOz: 12,
      associatedTapId: null,
      item: {
        id: "item-can",
        name: "Test Can",
        category: "CAN_BOTTLE",
        active: true,
        taxCategoryId: "tax-cat-1",
        taxCategory: { id: "tax-cat-1", name: "Standard", isDefault: true, taxes: ratePercent ? [{ id: `tax-${ratePercent}`, name: "Sales tax", kind: "PERCENT" as const, amount: String(ratePercent), compound: false, sortOrder: 0, active: true }] : [] },
        variants: [],
      },
    },
  };
}

describe("computeDeposit", () => {
  it("charges the flat rate once per CAN_BOTTLE item, ignoring price and non-CAN_BOTTLE items", () => {
    const items = [orderItem("7.00"), canBottleItem("6.00"), canBottleItem("6.00")];
    expect(computeDeposit(items, 0.1)).toBeCloseTo(0.2, 5);
  });

  it("returns 0 when depositAmount is 0 (venue has bottle deposits disabled)", () => {
    expect(computeDeposit([canBottleItem("6.00")], 0)).toBe(0);
  });
});

describe("billing calculations", () => {
  it("computes subtotal as the sum of line item prices", () => {
    const items = [orderItem("7.00"), orderItem("13.50"), orderItem("2.75")];
    expect(computeSubtotal(items)).toBeCloseTo(23.25, 5);
  });

  it("computes tax using each item's own tax category rate", () => {
    expect(computeTax([orderItem("100.00", 8)])).toBeCloseTo(8, 5);
  });

  it("sums tax across items at DIFFERENT rates in the same order", () => {
    // $10 beer at 8%, $10 food at 0% -> $0.80 total, not $1.60 (a flat
    // rate on the whole $20) and not $0 (if the 0% rate wrongly won out).
    const tax = computeTax([orderItem("10.00", 8), orderItem("10.00", 0)]);
    expect(tax).toBeCloseTo(0.8, 5);
  });

  it("treats an order item with no tax category data as $0 tax rather than throwing", () => {
    const bare: OrderItem = {
      id: "oi-1",
      tabId: "tab-1",
      variantId: "variant-1",
      price: "10.00",
      volumeOzDeducted: 16,
      createdAt: new Date().toISOString(),
    };
    expect(computeTax([bare])).toBe(0);
  });

  it("computes subtotal, tax, and total together", () => {
    const items = [orderItem("10.00", 8), orderItem("5.00", 8)];
    const { subtotal, tax, deposit, total } = computeTotal(items);
    expect(subtotal).toBeCloseTo(15, 5);
    expect(tax).toBeCloseTo(15 * 0.08, 5);
    expect(deposit).toBe(0);
    expect(total).toBeCloseTo(15 + 15 * 0.08, 5);
  });

  it("folds a bottle/can deposit into the total when a depositAmount is passed", () => {
    const items = [orderItem("10.00", 8), canBottleItem("6.00")];
    const { subtotal, tax, deposit, total } = computeTotal(items, 0.1);
    expect(subtotal).toBeCloseTo(16, 5);
    expect(tax).toBeCloseTo(0.8, 5);
    expect(deposit).toBeCloseTo(0.1, 5);
    expect(total).toBeCloseTo(16.9, 5);
  });

  it("returns zeroed totals for an empty bill", () => {
    const { subtotal, tax, deposit, total } = computeTotal([]);
    expect(subtotal).toBe(0);
    expect(tax).toBe(0);
    expect(deposit).toBe(0);
    expect(total).toBe(0);
  });
});

describe("fluidLevelStatus", () => {
  it("is green above 30%", () => {
    expect(fluidLevelStatus(31, 100)).toBe("green");
  });
  it("is yellow between 10% and 30% inclusive of the lower bound", () => {
    expect(fluidLevelStatus(30, 100)).toBe("yellow");
    expect(fluidLevelStatus(10, 100)).toBe("yellow");
  });
  it("is red below 10%", () => {
    expect(fluidLevelStatus(9.99, 100)).toBe("red");
    expect(fluidLevelStatus(0, 100)).toBe("red");
  });
});
