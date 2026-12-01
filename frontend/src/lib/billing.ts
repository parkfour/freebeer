// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { OrderItem } from "../types";
import { computeTaxLines, type TaxLine } from "./taxes";

export function computeSubtotal(orderItems: OrderItem[]): number {
  return orderItems.reduce((sum, item) => sum + Number(item.price), 0);
}

/**
 * Sums tax per order item at ITS OWN item's tax category rate, not one
 * flat rate applied to the whole order — mirrors the backend's
 * lib/pricing.ts computeTax exactly (see TaxCategory's schema doc
 * comment for why rates are owner-managed per item, not a fixed flat
 * rate). An order item missing its nested variant.item.taxCategory
 * (a response that didn't include it) contributes $0 tax rather than
 * throwing — display-only math should degrade, not crash the bill.
 */
/** Each tax charged on these items as its own rounded line, plus their total: the same calculation the server charges with (lib/taxes.ts). */
export function computeTaxBreakdown(orderItems: OrderItem[]): { lines: TaxLine[]; total: number } {
  return computeTaxLines(orderItems.map((item) => ({ price: item.price, taxes: item.variant?.item?.taxCategory?.taxes ?? [] })));
}

export function computeTax(orderItems: OrderItem[]): number {
  return computeTaxBreakdown(orderItems).total;
}

/**
 * State-mandated bottle/can deposit: a FLAT per-container fee, not a
 * percentage of price — mirrors the backend's lib/pricing.ts
 * computeDeposit exactly. Only CAN_BOTTLE-category items count;
 * growlers/crowlers are DRAFT-category tap pours in this schema, so
 * they're excluded automatically. `depositAmount` is 0 whenever the
 * venue has bottle deposits disabled (see VenueFeatureFlags.
 * bottleDepositEnabled) — callers pass 0 rather than skipping the
 * call, same "$0 flows through the same code path" convention as the
 * backend.
 */
export function computeDeposit(orderItems: OrderItem[], depositAmount: number): number {
  const eligibleCount = orderItems.filter((item) => item.variant?.item?.category === "CAN_BOTTLE").length;
  return Math.round(eligibleCount * depositAmount * 100) / 100;
}

export function computeTotal(
  orderItems: OrderItem[],
  depositAmount = 0
): {
  subtotal: number;
  tax: number;
  taxLines: TaxLine[];
  deposit: number;
  total: number;
} {
  const subtotal = computeSubtotal(orderItems);
  const { lines: taxLines, total: tax } = computeTaxBreakdown(orderItems);
  const deposit = computeDeposit(orderItems, depositAmount);
  return { subtotal, tax, taxLines, deposit, total: subtotal + tax + deposit };
}

/**
 * Mirrors the backend's payments/split.ts splitAmountIntoShares exactly —
 * display only. The actual charged amount for a split share is always
 * computed server-side (see api.ts's splitCheckoutCardShare/CashShare);
 * this exists purely so the split-bill buttons and SplitCheckoutStepper
 * show identical per-share dollar amounts to what the server will
 * eventually charge, without either trusting a client-computed figure as
 * the real charge or waiting on a round-trip just to display it.
 */
export function splitAmountIntoShares(totalAmount: number, shareCount: number): number[] {
  if (!Number.isInteger(shareCount) || shareCount <= 0) {
    throw new RangeError("shareCount must be a positive integer");
  }
  if (!(totalAmount > 0)) {
    throw new RangeError("totalAmount must be a positive number");
  }

  const totalCents = Math.round(totalAmount * 100);
  const baseCents = Math.floor(totalCents / shareCount);
  const remainderCents = totalCents - baseCents * shareCount;

  const shares: number[] = [];
  for (let i = 0; i < shareCount; i++) {
    const cents = baseCents + (i < remainderCents ? 1 : 0);
    shares.push(cents / 100);
  }
  return shares;
}

export function fluidLevelStatus(remainingOz: number, kegCapacityOz: number): "green" | "yellow" | "red" {
  if (kegCapacityOz <= 0) return "red";
  const pct = remainingOz / kegCapacityOz;
  if (pct > 0.3) return "green";
  if (pct >= 0.1) return "yellow";
  return "red";
}
