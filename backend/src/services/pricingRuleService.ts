// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ItemCategory, PricingRule } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export class PricingRuleNotFoundError extends Error {
  constructor(public ruleId: string) {
    super(`Pricing rule ${ruleId} not found.`);
    this.name = "PricingRuleNotFoundError";
  }
}

export class InvalidPricingRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPricingRuleError";
  }
}

export class NotAManualRuleError extends Error {
  constructor(public ruleId: string) {
    super(`Pricing rule ${ruleId} is not a MANUAL-schedule rule.`);
    this.name = "NotAManualRuleError";
  }
}

export interface PricingRuleInput {
  name: string;
  active?: boolean;
  scopeType: "CATEGORY" | "TAP" | "ITEM" | "VARIANT";
  categoryScope?: ItemCategory;
  tapId?: string;
  itemId?: string;
  variantId?: string;
  scheduleType: "RECURRING" | "DATE_RANGE" | "MANUAL";
  recurringDaysOfWeek?: number[];
  recurringStartTime?: string;
  recurringEndTime?: string;
  rangeStart?: Date;
  rangeEnd?: Date;
  discountType: "PERCENT_OFF" | "AMOUNT_OFF" | "FLAT_PRICE";
  discountValue: number;
}

/** Exactly one scope target and one schedule shape must be given, matching scopeType/scheduleType — this is what keeps resolvePrice() from ever having to guess which field means what. */
function validateRuleInput(input: PricingRuleInput): void {
  const scopeFieldsGiven = [
    input.categoryScope !== undefined,
    input.tapId !== undefined,
    input.itemId !== undefined,
    input.variantId !== undefined,
  ].filter(Boolean).length;
  if (scopeFieldsGiven !== 1) {
    throw new InvalidPricingRuleError("Provide exactly one of categoryScope, tapId, itemId, or variantId.");
  }
  const scopeFieldMatchesType: Record<PricingRuleInput["scopeType"], boolean> = {
    CATEGORY: input.categoryScope !== undefined,
    TAP: input.tapId !== undefined,
    ITEM: input.itemId !== undefined,
    VARIANT: input.variantId !== undefined,
  };
  if (!scopeFieldMatchesType[input.scopeType]) {
    throw new InvalidPricingRuleError(`scopeType "${input.scopeType}" does not match the scope field provided.`);
  }

  if (input.scheduleType === "RECURRING") {
    if (!input.recurringDaysOfWeek?.length || !input.recurringStartTime || !input.recurringEndTime) {
      throw new InvalidPricingRuleError("RECURRING rules require recurringDaysOfWeek, recurringStartTime, and recurringEndTime.");
    }
  } else if (input.scheduleType === "DATE_RANGE") {
    if (!input.rangeStart || !input.rangeEnd) {
      throw new InvalidPricingRuleError("DATE_RANGE rules require rangeStart and rangeEnd.");
    }
    if (input.rangeStart >= input.rangeEnd) {
      throw new InvalidPricingRuleError("rangeStart must be before rangeEnd.");
    }
  }
  // MANUAL rules need no schedule fields up front — manualActivatedAt is set later via setManualActivation().

  if (input.discountType === "PERCENT_OFF" && (input.discountValue <= 0 || input.discountValue > 100)) {
    throw new InvalidPricingRuleError("A percent-off discount must be between 0 and 100.");
  }
  if (input.discountValue < 0) {
    throw new InvalidPricingRuleError("discountValue must not be negative.");
  }
}

export async function listPricingRules(): Promise<PricingRule[]> {
  return prisma.pricingRule.findMany({ orderBy: { createdAt: "desc" } });
}

export async function createPricingRule(input: PricingRuleInput): Promise<PricingRule> {
  validateRuleInput(input);
  return prisma.pricingRule.create({
    data: {
      name: input.name,
      active: input.active ?? true,
      scopeType: input.scopeType,
      categoryScope: input.categoryScope,
      tapId: input.tapId,
      itemId: input.itemId,
      variantId: input.variantId,
      scheduleType: input.scheduleType,
      recurringDaysOfWeek: input.recurringDaysOfWeek ?? [],
      recurringStartTime: input.recurringStartTime,
      recurringEndTime: input.recurringEndTime,
      rangeStart: input.rangeStart,
      rangeEnd: input.rangeEnd,
      discountType: input.discountType,
      discountValue: input.discountValue,
    },
  });
}

export async function updatePricingRule(id: string, input: PricingRuleInput): Promise<PricingRule> {
  validateRuleInput(input);
  const existing = await prisma.pricingRule.findUnique({ where: { id } });
  if (!existing) throw new PricingRuleNotFoundError(id);

  return prisma.pricingRule.update({
    where: { id },
    data: {
      name: input.name,
      active: input.active ?? existing.active,
      scopeType: input.scopeType,
      categoryScope: input.categoryScope ?? null,
      tapId: input.tapId ?? null,
      itemId: input.itemId ?? null,
      variantId: input.variantId ?? null,
      scheduleType: input.scheduleType,
      recurringDaysOfWeek: input.recurringDaysOfWeek ?? [],
      recurringStartTime: input.recurringStartTime ?? null,
      recurringEndTime: input.recurringEndTime ?? null,
      rangeStart: input.rangeStart ?? null,
      rangeEnd: input.rangeEnd ?? null,
      discountType: input.discountType,
      discountValue: input.discountValue,
    },
  });
}

export async function deletePricingRule(id: string): Promise<void> {
  try {
    await prisma.pricingRule.delete({ where: { id } });
  } catch {
    throw new PricingRuleNotFoundError(id);
  }
}

/** Turns a MANUAL rule on ("kick the keg" starting now) or off. expiresAt is optional — an auto-expiry so staff don't have to remember to turn it back off. */
export async function setManualActivation(id: string, on: boolean, expiresAt?: Date): Promise<PricingRule> {
  const existing = await prisma.pricingRule.findUnique({ where: { id } });
  if (!existing) throw new PricingRuleNotFoundError(id);
  if (existing.scheduleType !== "MANUAL") throw new NotAManualRuleError(id);

  return prisma.pricingRule.update({
    where: { id },
    data: { manualActivatedAt: on ? new Date() : null, manualExpiresAt: on ? (expiresAt ?? null) : null },
  });
}

function isRuleInWindow(rule: PricingRule, now: Date): boolean {
  if (rule.scheduleType === "RECURRING") {
    if (!rule.recurringDaysOfWeek.includes(now.getDay())) return false;
    if (!rule.recurringStartTime || !rule.recurringEndTime) return false;
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const [startH, startM] = rule.recurringStartTime.split(":").map(Number);
    const [endH, endM] = rule.recurringEndTime.split(":").map(Number);
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;
    // Handles a window crossing midnight (e.g. 22:00-02:00), not just the common same-day case.
    return startMinutes <= endMinutes
      ? nowMinutes >= startMinutes && nowMinutes <= endMinutes
      : nowMinutes >= startMinutes || nowMinutes <= endMinutes;
  }
  if (rule.scheduleType === "DATE_RANGE") {
    return !!rule.rangeStart && !!rule.rangeEnd && now >= rule.rangeStart && now <= rule.rangeEnd;
  }
  // MANUAL
  return !!rule.manualActivatedAt && (!rule.manualExpiresAt || now < rule.manualExpiresAt);
}

/** Every currently-in-window, active rule — the input to resolvePrice() and the "does this tap have a live discount" badge check. */
export async function getActiveRules(now: Date = new Date()): Promise<PricingRule[]> {
  const rules = await prisma.pricingRule.findMany({ where: { active: true } });
  return rules.filter((r) => isRuleInWindow(r, now));
}

export interface ResolvedPrice {
  price: number;
  originalPrice?: number;
  ruleName?: string;
}

function applyDiscount(basePrice: number, rule: PricingRule): number {
  const value = Number(rule.discountValue);
  let discounted: number;
  if (rule.discountType === "PERCENT_OFF") discounted = basePrice * (1 - value / 100);
  else if (rule.discountType === "AMOUNT_OFF") discounted = basePrice - value;
  else discounted = value; // FLAT_PRICE
  return Math.max(0, Math.round(discounted * 100) / 100);
}

/**
 * Finds the most-specific active rule matching this variant — VARIANT >
 * ITEM > TAP > CATEGORY — and applies its discount. Ties within the same
 * specificity resolve to whichever active rule yields the lower price
 * (deterministic, never favors the house). Returns the base price
 * unchanged (no originalPrice/ruleName) when nothing applies.
 */
export function resolvePrice(
  variant: { id: string; itemId: string; price: unknown; associatedTapId: string | null },
  category: ItemCategory,
  activeRules: PricingRule[]
): ResolvedPrice {
  const basePrice = Number(variant.price);

  const tiers: PricingRule[][] = [
    activeRules.filter((r) => r.scopeType === "VARIANT" && r.variantId === variant.id),
    activeRules.filter((r) => r.scopeType === "ITEM" && r.itemId === variant.itemId),
    variant.associatedTapId ? activeRules.filter((r) => r.scopeType === "TAP" && r.tapId === variant.associatedTapId) : [],
    activeRules.filter((r) => r.scopeType === "CATEGORY" && r.categoryScope === category),
  ];

  for (const tier of tiers) {
    if (tier.length === 0) continue;
    const best = tier.reduce((lowest, candidate) =>
      applyDiscount(basePrice, candidate) < applyDiscount(basePrice, lowest) ? candidate : lowest
    );
    const price = applyDiscount(basePrice, best);
    if (price === basePrice) return { price: basePrice };
    return { price, originalPrice: basePrice, ruleName: best.name };
  }

  return { price: basePrice };
}

interface VariantLike {
  id: string;
  itemId: string;
  price: unknown;
  associatedTapId: string | null;
  [key: string]: unknown;
}
interface ItemLike {
  id: string;
  category: ItemCategory;
  variants: VariantLike[];
  [key: string]: unknown;
}

/**
 * The one helper both GET /api/items and GET /api/guest/menu call before
 * serializing their response — replaces each variant's price with its
 * resolved (possibly discounted) price and adds originalPrice/ruleName
 * when a rule actually changed it. Also returns which taps have at least
 * one discounted variant, for the tap-card badge (tap cards show no
 * price today, so the badge is a separate signal from the price itself).
 * Accepts already-fetched activeRules so a caller that needs both this
 * and getDiscountedTapIds (guest.ts's /menu, which returns taps and
 * items together) only queries active rules once.
 */
export async function attachEffectivePricing<T extends ItemLike>(
  items: T[],
  activeRules?: PricingRule[]
): Promise<{ items: T[]; discountedTapIds: string[] }> {
  const rules = activeRules ?? (await getActiveRules());
  const discountedTapIds = new Set<string>();

  const resolvedItems = items.map((item) => ({
    ...item,
    variants: item.variants.map((variant) => {
      const resolved = resolvePrice(variant as any, item.category, rules);
      if (resolved.originalPrice !== undefined && variant.associatedTapId) {
        discountedTapIds.add(variant.associatedTapId);
      }
      return { ...variant, price: resolved.price, originalPrice: resolved.originalPrice, ruleName: resolved.ruleName };
    }),
  }));

  return { items: resolvedItems, discountedTapIds: [...discountedTapIds] };
}

/**
 * For routes that need the tap-badge signal without already having
 * items/variants loaded (taps.ts's GET /, which returns bare Tap rows
 * with no variants included today) — queries every tap-linked variant
 * directly and resolves each against the same active-rules list.
 * Short-circuits to an empty set when nothing is active, the common case.
 */
export async function getDiscountedTapIds(activeRules?: PricingRule[]): Promise<Set<string>> {
  const rules = activeRules ?? (await getActiveRules());
  if (rules.length === 0) return new Set();

  const variants = await prisma.itemVariant.findMany({
    where: { associatedTapId: { not: null } },
    include: { item: true },
  });

  const result = new Set<string>();
  for (const variant of variants) {
    const resolved = resolvePrice(variant, variant.item.category, rules);
    if (resolved.originalPrice !== undefined && variant.associatedTapId) result.add(variant.associatedTapId);
  }
  return result;
}
