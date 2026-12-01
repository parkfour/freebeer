// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { splitAmountIntoShares } from "../../src/payments/split.js";

// Real money amounts are always exact cents (Prisma's Decimal(10,2)) — so
// generating totalAmount as integer-cents/100 rather than an arbitrary
// float is the realistic fuzz target here, not an evasion of edge cases.
// $1 to $1,000,000, 1 to 1,000 shares — well beyond anything a real split
// bill would need, deliberately pushed further to hunt for drift.
const totalCentsArb = fc.integer({ min: 1, max: 100_000_000 });
const shareCountArb = fc.integer({ min: 1, max: 1000 });

describe("splitAmountIntoShares (property-based)", () => {
  it("always returns exactly shareCount shares", () => {
    fc.assert(
      fc.property(totalCentsArb, shareCountArb, (totalCents, shareCount) => {
        const shares = splitAmountIntoShares(totalCents / 100, shareCount);
        expect(shares).toHaveLength(shareCount);
      })
    );
  });

  it("shares always sum EXACTLY back to the total, in cents — no floating-point drift ever", () => {
    fc.assert(
      fc.property(totalCentsArb, shareCountArb, (totalCents, shareCount) => {
        const shares = splitAmountIntoShares(totalCents / 100, shareCount);
        const summedCents = shares.reduce((sum, s) => sum + Math.round(s * 100), 0);
        expect(summedCents).toBe(totalCents);
      })
    );
  });

  it("no share is ever negative, and no two shares ever differ by more than one cent", () => {
    fc.assert(
      fc.property(totalCentsArb, shareCountArb, (totalCents, shareCount) => {
        const shares = splitAmountIntoShares(totalCents / 100, shareCount);
        const cents = shares.map((s) => Math.round(s * 100));
        expect(cents.every((c) => c >= 0)).toBe(true);
        expect(Math.max(...cents) - Math.min(...cents)).toBeLessThanOrEqual(1);
      })
    );
  });

  it("is deterministic: the same inputs always produce the same output", () => {
    fc.assert(
      fc.property(totalCentsArb, shareCountArb, (totalCents, shareCount) => {
        const a = splitAmountIntoShares(totalCents / 100, shareCount);
        const b = splitAmountIntoShares(totalCents / 100, shareCount);
        expect(a).toEqual(b);
      })
    );
  });

  it("splitting into 1 share always returns the whole amount, untouched", () => {
    fc.assert(
      fc.property(totalCentsArb, (totalCents) => {
        const shares = splitAmountIntoShares(totalCents / 100, 1);
        expect(shares).toEqual([totalCents / 100]);
      })
    );
  });

  it("rejects any non-positive or non-integer shareCount", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1000, max: 1000, noNaN: true }).filter((n) => !Number.isInteger(n) || n <= 0),
        (badShareCount) => {
          expect(() => splitAmountIntoShares(10, badShareCount)).toThrow(RangeError);
        }
      )
    );
  });

  it("rejects any non-positive totalAmount", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1_000_000, max: 0, noNaN: true }),
        (badAmount) => {
          expect(() => splitAmountIntoShares(badAmount, 3)).toThrow(RangeError);
        }
      )
    );
  });
});
