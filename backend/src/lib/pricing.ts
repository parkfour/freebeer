// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Prisma } from "@prisma/client";
import { computeTaxLines, type TaxDefinition, type TaxLine } from "./taxes.js";

export function computeSubtotal(orderItems: { price: Prisma.Decimal | string | number }[]): number {
  return orderItems.reduce((sum, item) => sum + Number(item.price), 0);
}

/**
 * Load an item's tax category with the taxes it charges: use as
 * `taxCategory: TAX_CATEGORY_INCLUDE` wherever order items' tax is computed
 * or shown. Taxes are bundled per category (see the Tax model).
 */
export const TAX_CATEGORY_INCLUDE = { include: { taxes: true } } as const;

export interface OrderItemForTax {
  price: Prisma.Decimal | string | number;
  variant: { item: { taxCategory: { taxes: TaxDefinition[] } } };
}

/** Each tax charged on these order items, as its own rounded line, plus their total (lib/taxes.ts). */
export function computeTaxBreakdown(orderItems: OrderItemForTax[]): { lines: TaxLine[]; total: number } {
  return computeTaxLines(orderItems.map((oi) => ({ price: oi.price, taxes: oi.variant.item.taxCategory.taxes })));
}

/** Total tax on these order items: every tax of each item's own category (lib/taxes.ts). */
export function computeTax(orderItems: OrderItemForTax[]): number {
  return computeTaxBreakdown(orderItems).total;
}

/** A tax breakdown as PaymentTransactionTax rows, for a nested `taxLines: { create }` on the payment. */
export function taxLineSnapshots(lines: TaxLine[]) {
  return lines.map((l) => ({ taxId: l.taxId, name: l.name, kind: l.kind, rate: l.rate, amount: l.amount }));
}

export interface OrderItemForDeposit {
  variant: { item: { category: string } };
}

/**
 * State-mandated bottle/can deposit: a FLAT per-container fee, not a
 * percentage of price, so — unlike computeTax — this never reads
 * `item.price` at all. Only CAN_BOTTLE-category items count; growlers
 * and crowlers are DRAFT-category tap pours in this schema (see
 * VenueFeatureFlags.bottleDepositEnabled's doc comment), so they're
 * excluded with no separate check needed. `depositAmount` is 0 when
 * the venue has bottle deposits disabled — callers pass 0 rather than
 * skipping the call, so the $0 total still flows through the same
 * single code path as everywhere else.
 */
export function computeDeposit(orderItems: OrderItemForDeposit[], depositAmount: number): number {
  const eligibleCount = orderItems.filter((item) => item.variant.item.category === "CAN_BOTTLE").length;
  return Math.round(eligibleCount * depositAmount * 100) / 100;
}
