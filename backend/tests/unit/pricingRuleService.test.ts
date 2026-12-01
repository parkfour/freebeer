// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { resolvePrice } from "../../src/services/pricingRuleService.js";
import type { PricingRule } from "@prisma/client";

function makeRule(overrides: Partial<PricingRule> = {}): PricingRule {
  return {
    id: "rule-1",
    name: "Test Rule",
    active: true,
    scopeType: "CATEGORY",
    categoryScope: "DRAFT",
    tapId: null,
    itemId: null,
    variantId: null,
    scheduleType: "MANUAL",
    recurringDaysOfWeek: [],
    recurringStartTime: null,
    recurringEndTime: null,
    rangeStart: null,
    rangeEnd: null,
    manualActivatedAt: new Date(),
    manualExpiresAt: null,
    discountType: "PERCENT_OFF",
    discountValue: "20" as any,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

const variant = { id: "variant-1", itemId: "item-1", price: "10.00", associatedTapId: "tap-1" };

describe("resolvePrice", () => {
  it("returns the base price unchanged when no rules apply", () => {
    const result = resolvePrice(variant, "DRAFT", []);
    expect(result).toEqual({ price: 10 });
  });

  it("applies a PERCENT_OFF discount", () => {
    const rule = makeRule({ scopeType: "CATEGORY", categoryScope: "DRAFT", discountType: "PERCENT_OFF", discountValue: "20" as any });
    const result = resolvePrice(variant, "DRAFT", [rule]);
    expect(result.price).toBeCloseTo(8, 5);
    expect(result.originalPrice).toBe(10);
    expect(result.ruleName).toBe("Test Rule");
  });

  it("applies an AMOUNT_OFF discount", () => {
    const rule = makeRule({ discountType: "AMOUNT_OFF", discountValue: "3.50" as any });
    const result = resolvePrice(variant, "DRAFT", [rule]);
    expect(result.price).toBeCloseTo(6.5, 5);
  });

  it("applies a FLAT_PRICE override", () => {
    const rule = makeRule({ discountType: "FLAT_PRICE", discountValue: "4.00" as any });
    const result = resolvePrice(variant, "DRAFT", [rule]);
    expect(result.price).toBe(4);
  });

  it("never goes negative even with a large AMOUNT_OFF", () => {
    const rule = makeRule({ discountType: "AMOUNT_OFF", discountValue: "50" as any });
    const result = resolvePrice(variant, "DRAFT", [rule]);
    expect(result.price).toBe(0);
  });

  it("ignores a rule scoped to a different category/tap/item/variant", () => {
    const categoryMismatch = makeRule({ scopeType: "CATEGORY", categoryScope: "FOOD" });
    const tapMismatch = makeRule({ scopeType: "TAP", categoryScope: null, tapId: "other-tap" });
    const itemMismatch = makeRule({ scopeType: "ITEM", categoryScope: null, itemId: "other-item" });
    const variantMismatch = makeRule({ scopeType: "VARIANT", categoryScope: null, variantId: "other-variant" });
    const result = resolvePrice(variant, "DRAFT", [categoryMismatch, tapMismatch, itemMismatch, variantMismatch]);
    expect(result).toEqual({ price: 10 });
  });

  describe("specificity precedence: VARIANT > ITEM > TAP > CATEGORY", () => {
    it("a VARIANT rule wins over an ITEM, TAP, and CATEGORY rule all matching the same variant", () => {
      const categoryRule = makeRule({ id: "cat", scopeType: "CATEGORY", categoryScope: "DRAFT", discountType: "FLAT_PRICE", discountValue: "9" as any });
      const tapRule = makeRule({ id: "tap", scopeType: "TAP", categoryScope: null, tapId: "tap-1", discountType: "FLAT_PRICE", discountValue: "8" as any });
      const itemRule = makeRule({ id: "item", scopeType: "ITEM", categoryScope: null, itemId: "item-1", discountType: "FLAT_PRICE", discountValue: "7" as any });
      const variantRule = makeRule({ id: "variant", name: "Variant Special", scopeType: "VARIANT", categoryScope: null, variantId: "variant-1", discountType: "FLAT_PRICE", discountValue: "6" as any });

      const result = resolvePrice(variant, "DRAFT", [categoryRule, tapRule, itemRule, variantRule]);
      expect(result.price).toBe(6);
      expect(result.ruleName).toBe("Variant Special");
    });

    it("a TAP rule wins over a CATEGORY rule when no ITEM/VARIANT rule matches", () => {
      const categoryRule = makeRule({ scopeType: "CATEGORY", categoryScope: "DRAFT", discountType: "FLAT_PRICE", discountValue: "9" as any });
      const tapRule = makeRule({ name: "Kick the Keg", scopeType: "TAP", categoryScope: null, tapId: "tap-1", discountType: "FLAT_PRICE", discountValue: "4" as any });
      const result = resolvePrice(variant, "DRAFT", [categoryRule, tapRule]);
      expect(result.price).toBe(4);
      expect(result.ruleName).toBe("Kick the Keg");
    });
  });

  it("ties at equal specificity resolve to the lower price for the guest", () => {
    const ruleA = makeRule({ id: "a", name: "A", scopeType: "TAP", categoryScope: null, tapId: "tap-1", discountType: "FLAT_PRICE", discountValue: "5" as any });
    const ruleB = makeRule({ id: "b", name: "B", scopeType: "TAP", categoryScope: null, tapId: "tap-1", discountType: "FLAT_PRICE", discountValue: "3" as any });
    const result = resolvePrice(variant, "DRAFT", [ruleA, ruleB]);
    expect(result.price).toBe(3);
    expect(result.ruleName).toBe("B");
  });

  it("does not report originalPrice/ruleName when the resolved discount equals the base price", () => {
    const rule = makeRule({ discountType: "FLAT_PRICE", discountValue: "10.00" as any });
    const result = resolvePrice(variant, "DRAFT", [rule]);
    expect(result).toEqual({ price: 10 });
  });
});
