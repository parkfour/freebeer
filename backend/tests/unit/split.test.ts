// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { splitAmountIntoShares } from "../../src/payments/split.js";

function sumCents(shares: number[]): number {
  return shares.reduce((sum, s) => sum + Math.round(s * 100), 0);
}

describe("splitAmountIntoShares", () => {
  it("splits an evenly-divisible amount into equal shares", () => {
    const shares = splitAmountIntoShares(30, 3);
    expect(shares).toEqual([10, 10, 10]);
  });

  it("distributes remainder cents one-per-share so the total balances exactly", () => {
    // $10.01 split 3 ways: naive division is $3.336666... repeating.
    const shares = splitAmountIntoShares(10.01, 3);
    expect(sumCents(shares)).toBe(1001);
    expect(shares).toEqual([3.34, 3.34, 3.33]);
  });

  it("never lets any two shares differ by more than one cent", () => {
    const shares = splitAmountIntoShares(100.07, 7);
    const cents = shares.map((s) => Math.round(s * 100));
    expect(Math.max(...cents) - Math.min(...cents)).toBeLessThanOrEqual(1);
    expect(sumCents(shares)).toBe(10007);
  });

  it("balances exactly to the cent across a wide range of amounts and share counts (no floating-point drift)", () => {
    for (let cents = 1; cents <= 5000; cents += 37) {
      for (const shareCount of [2, 3, 4, 5, 6, 7]) {
        const shares = splitAmountIntoShares(cents / 100, shareCount);
        expect(shares).toHaveLength(shareCount);
        expect(sumCents(shares)).toBe(cents);
      }
    }
  });

  it("handles a single share (no split) as the full amount", () => {
    expect(splitAmountIntoShares(42.5, 1)).toEqual([42.5]);
  });

  it("rejects a non-positive share count", () => {
    expect(() => splitAmountIntoShares(10, 0)).toThrow(RangeError);
    expect(() => splitAmountIntoShares(10, -1)).toThrow(RangeError);
  });

  it("rejects a non-positive total amount", () => {
    expect(() => splitAmountIntoShares(0, 2)).toThrow(RangeError);
    expect(() => splitAmountIntoShares(-5, 2)).toThrow(RangeError);
  });
});
