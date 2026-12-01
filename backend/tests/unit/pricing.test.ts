// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { computeSubtotal, computeTax, computeDeposit, type OrderItemForTax, type OrderItemForDeposit } from "../../src/lib/pricing.js";

// An item whose tax category charges one tax at ratePercent (none at 0%),
// which is what every pre-multi-tax category migrated to.
function orderItem(price: number, ratePercent: number): OrderItemForTax {
  const taxes = ratePercent
    ? [{ id: `tax-${ratePercent}`, name: `${ratePercent}% tax`, kind: "PERCENT" as const, amount: ratePercent, compound: false, sortOrder: 0, active: true }]
    : [];
  return { price, variant: { item: { taxCategory: { taxes } } } };
}

function depositItem(category: string): OrderItemForDeposit {
  return { variant: { item: { category } } };
}

describe("computeSubtotal", () => {
  it("sums order item prices, ignoring tax category entirely", () => {
    expect(computeSubtotal([orderItem(7, 8), orderItem(13, 0)])).toBe(20);
  });
});

describe("computeTax", () => {
  it("computes a single item's tax at its own category's rate", () => {
    expect(computeTax([orderItem(10, 8)])).toBe(0.8);
  });

  it("sums tax across items at DIFFERENT rates in the same order — the whole point of per-category tax", () => {
    // $10 beer at 8%, $10 food at 0% -> $0.80 total, not $1.60 (a flat
    // rate applied to the whole $20 subtotal) and not $0 (if food's
    // rate wrongly won out).
    const tax = computeTax([orderItem(10, 8), orderItem(10, 0)]);
    expect(tax).toBe(0.8);
  });

  it("handles three different rates in one order", () => {
    // beer 8%, wine 15%, merch 6%
    const tax = computeTax([orderItem(20, 8), orderItem(15, 15), orderItem(10, 6)]);
    expect(tax).toBeCloseTo(20 * 0.08 + 15 * 0.15 + 10 * 0.06, 5);
  });

  it("returns 0 for an empty order", () => {
    expect(computeTax([])).toBe(0);
  });

  it("rounds the total once, not per line item", () => {
    // Three items whose individual tax would round differently than the
    // summed-then-rounded total — proves rounding happens once at the end.
    const items = [orderItem(0.33, 8), orderItem(0.33, 8), orderItem(0.34, 8)];
    const tax = computeTax(items);
    expect(tax).toBe(Math.round(1.0 * 0.08 * 100) / 100);
  });
});

describe("computeDeposit", () => {
  it("charges the flat rate once per CAN_BOTTLE item, ignoring price entirely", () => {
    const items = [depositItem("CAN_BOTTLE"), depositItem("CAN_BOTTLE")];
    expect(computeDeposit(items, 0.1)).toBeCloseTo(0.2, 5);
  });

  it("excludes every non-CAN_BOTTLE category — growlers/crowlers are DRAFT in this schema, not CAN_BOTTLE", () => {
    const items = [depositItem("CAN_BOTTLE"), depositItem("DRAFT"), depositItem("FOOD"), depositItem("MERCH")];
    expect(computeDeposit(items, 0.1)).toBeCloseTo(0.1, 5);
  });

  it("returns 0 when the rate is 0 (venue has bottle deposits disabled)", () => {
    const items = [depositItem("CAN_BOTTLE"), depositItem("CAN_BOTTLE")];
    expect(computeDeposit(items, 0)).toBe(0);
  });

  it("returns 0 for an empty order", () => {
    expect(computeDeposit([], 0.1)).toBe(0);
  });

  it("rounds the total once, not per line item", () => {
    const items = [depositItem("CAN_BOTTLE"), depositItem("CAN_BOTTLE"), depositItem("CAN_BOTTLE")];
    expect(computeDeposit(items, 0.1)).toBe(Math.round(3 * 0.1 * 100) / 100);
  });
});
