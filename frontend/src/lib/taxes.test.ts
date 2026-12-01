// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

// Same cases as backend/tests/unit/taxes.test.ts: the two engines must
// agree to the cent, or a guest is shown one total and charged another.
import { describe, it, expect } from "vitest";
import { computeTaxLines, type TaxDefinition } from "./taxes";

const tax = (id: string, over: Partial<TaxDefinition> = {}): TaxDefinition => ({
  id, name: id, kind: "PERCENT", amount: 0, compound: false, sortOrder: 0, active: true, ...over,
});

describe("computeTaxLines", () => {
  it("matches the old single-rate behaviour for one percentage tax", () => {
    const sales = tax("sales", { amount: 8 });
    expect(computeTaxLines([{ price: "7.00", taxes: [sales] }])).toEqual({
      lines: [{ taxId: "sales", name: "sales", kind: "PERCENT", rate: 8, amount: 0.56 }],
      total: 0.56,
    });
  });

  it("charges several taxes as separate lines, each on the price", () => {
    const state = tax("state", { amount: "6.25", sortOrder: 1 });
    const city = tax("city", { amount: 2, sortOrder: 2 });
    const { lines, total } = computeTaxLines([{ price: 10, taxes: [city, state] }]);
    expect(lines.map((l) => [l.taxId, l.amount])).toEqual([["state", 0.63], ["city", 0.2]]);
    expect(total).toBe(0.83);
  });

  it("charges a flat per-item fee once per item, regardless of price", () => {
    const excise = tax("excise", { kind: "FLAT_PER_ITEM", amount: "0.05" });
    const { lines } = computeTaxLines([{ price: 7, taxes: [excise] }, { price: 12, taxes: [excise] }, { price: 3, taxes: [excise] }]);
    expect(lines).toEqual([expect.objectContaining({ taxId: "excise", amount: 0.15 })]);
  });

  it("computes a compound tax on the price plus the taxes before it", () => {
    const gst = tax("gst", { amount: 5, sortOrder: 1 });
    const qst = tax("qst", { amount: "9.975", sortOrder: 2, compound: true });
    const { lines, total } = computeTaxLines([{ price: 100, taxes: [gst, qst] }]);
    // QST on 105.00, not 100.00: 10.47375 -> 10.47
    expect(lines.map((l) => [l.taxId, l.amount])).toEqual([["gst", 5], ["qst", 10.47]]);
    expect(total).toBe(15.47);
  });

  it("includes an earlier flat fee in a compound tax's base", () => {
    const fee = tax("fee", { kind: "FLAT_PER_ITEM", amount: 1, sortOrder: 1 });
    const sales = tax("sales", { amount: 10, sortOrder: 2, compound: true });
    expect(computeTaxLines([{ price: 9, taxes: [fee, sales] }]).lines.map((l) => l.amount)).toEqual([1, 1]);
  });

  it("doesn't charge a retired tax", () => {
    const old = tax("old", { amount: 50, active: false });
    const current = tax("current", { amount: 10 });
    expect(computeTaxLines([{ price: 10, taxes: [old, current] }]).lines.map((l) => l.taxId)).toEqual(["current"]);
  });

  it("charges each item only the taxes of its own category", () => {
    const state = tax("state", { amount: 5, sortOrder: 1 });
    const liquor = tax("liquor", { amount: 10, sortOrder: 2 });
    const { lines } = computeTaxLines([
      { price: 10, taxes: [state, liquor] }, // a beer
      { price: 20, taxes: [state] }, // food
    ]);
    expect(lines.map((l) => [l.taxId, l.amount])).toEqual([["state", 1.5], ["liquor", 1]]);
  });

  it("rounds per tax line across the bill, not per item", () => {
    const state = tax("state", { amount: "6.25" });
    // 0.00625 per item would round to 0.00 each; the line totals 0.0125 -> 0.01.
    expect(computeTaxLines([{ price: "0.10", taxes: [state] }, { price: "0.10", taxes: [state] }]).total).toBe(0.01);
  });

  it("returns no lines for an untaxed bill", () => {
    expect(computeTaxLines([{ price: 5, taxes: [] }])).toEqual({ lines: [], total: 0 });
  });
});
