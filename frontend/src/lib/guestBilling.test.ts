// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { computeGuestTipAmount, computeGuestTotal } from "./guestBilling";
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

describe("computeGuestTipAmount", () => {
  it("computes a percentage tip off the subtotal", () => {
    expect(computeGuestTipAmount(20, { type: "percent", percent: 18 })).toBeCloseTo(3.6, 5);
    expect(computeGuestTipAmount(20, { type: "percent", percent: 20 })).toBeCloseTo(4.0, 5);
    expect(computeGuestTipAmount(20, { type: "percent", percent: 25 })).toBeCloseTo(5.0, 5);
  });

  it("uses a custom tip amount directly", () => {
    expect(computeGuestTipAmount(20, { type: "custom", amount: 7.5 })).toBe(7.5);
  });

  it("clamps a negative custom tip to zero", () => {
    expect(computeGuestTipAmount(20, { type: "custom", amount: -5 })).toBe(0);
  });
});

describe("computeGuestTotal", () => {
  it("combines subtotal, tax, and tip into a total", () => {
    const items = [orderItem("7.00"), orderItem("13.00")]; // subtotal 20
    const result = computeGuestTotal(items, { type: "percent", percent: 20 });

    expect(result.subtotal).toBeCloseTo(20, 5);
    expect(result.tax).toBeCloseTo(20 * 0.08, 5);
    expect(result.deposit).toBe(0);
    expect(result.tip).toBeCloseTo(4.0, 5);
    expect(result.total).toBeCloseTo(20 + 20 * 0.08 + 4.0, 5);
  });

  it("folds a bottle/can deposit into the total when a depositAmount is passed", () => {
    const items = [orderItem("10.00"), canBottleItem("6.00")]; // pint 10 @ 8%, can 6 @ 0%
    const result = computeGuestTotal(items, { type: "custom", amount: 0 }, 0.1);

    expect(result.subtotal).toBeCloseTo(16, 5);
    expect(result.tax).toBeCloseTo(0.8, 5);
    expect(result.deposit).toBeCloseTo(0.1, 5);
    expect(result.total).toBeCloseTo(16.9, 5);
  });
});
