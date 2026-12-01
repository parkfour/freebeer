// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { prisma } from "../lib/prisma.js";
import { businessDateOf } from "../lib/businessDate.js";

// Only ever used as a fallback for transactions captured before
// PaymentTransaction.taxAmount existed (see that field's schema doc
// comment) — every transaction captured since then stores its real
// computed tax directly, which is the only way to be correct once tax
// rates vary per item (TaxCategory). This flat rate is deliberately
// NOT exported/reused anywhere else.
const LEGACY_FLAT_TAX_RATE = 0.08;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface SalesSummaryRow {
  date: string;
  tender: "CASH" | "CARD";
  grossSales: number;
  tax: number;
  // Bottle/can deposit total collected — separate from tax so an owner
  // can remit it to the state as its own line, the actual point of
  // storing PaymentTransaction.depositAmount at capture time. 0 for any
  // pre-cutover row that predates the column, or any row from before
  // bottle deposits were ever enabled — there's no flat-rate-style
  // fallback to approximate this the way tax has one, since a deposit
  // was either charged (and stored) or wasn't charged at all.
  deposits: number;
  tips: number;
  refunds: number;
  net: number;
  // tax split per tax (state, city, liquor...), from each payment's stored
  // tax lines; sums to `tax`. Tax with no stored lines (payments from before
  // per-tax lines) is shown as UNITEMISED_TAX.
  taxes: { name: string; amount: number }[];
}

export const UNITEMISED_TAX = "Other (not itemised)";

/**
 * Gross/tax/tips/refunds/net, bucketed by business date (the venue's local
 * calendar day, see lib/businessDate.ts) and by tender (CASH vs. every card
 * provider collapsed into "CARD": the owner cares about cash vs. card, not
 * which card processor).
 *
 * A sale counts on the day it was captured, a refund on the day it was
 * refunded, for the amount actually refunded (refunds can be partial). A
 * refunded sale still counts toward its own day's grossSales/tax/tips, and
 * the refund nets it back out on the refund's day: a same-day full refund
 * reports net 0, and a refund days later never rewrites the closed sale day.
 */
export async function getSalesSummary(from: Date, to: Date): Promise<SalesSummaryRow[]> {
  const [sales, refunds] = await Promise.all([
    prisma.paymentTransaction.findMany({
      where: { createdAt: { gte: from, lte: to }, state: { in: ["CAPTURED", "REFUNDED"] } },
      select: {
        providerId: true,
        amount: true,
        tipAmount: true,
        taxAmount: true,
        depositAmount: true,
        createdAt: true,
        taxLines: { select: { name: true, amount: true } },
      },
    }),
    prisma.paymentTransaction.findMany({
      where: { state: "REFUNDED", refundedAt: { gte: from, lte: to } },
      select: { providerId: true, amount: true, tipAmount: true, refundedAt: true, refundedAmount: true },
    }),
  ]);

  const buckets = new Map<string, SalesSummaryRow>();
  const taxesByRow = new Map<SalesSummaryRow, Map<string, number>>();
  const addTax = (row: SalesSummaryRow, name: string, amount: number) => {
    const byName = taxesByRow.get(row) ?? new Map<string, number>();
    byName.set(name, (byName.get(name) ?? 0) + amount);
    taxesByRow.set(row, byName);
  };
  const rowFor = (when: Date, providerId: string): SalesSummaryRow => {
    const tender: "CASH" | "CARD" = providerId === "CASH" ? "CASH" : "CARD";
    const date = businessDateOf(when);
    const key = `${date}:${tender}`;
    let row = buckets.get(key);
    if (!row) {
      row = { date, tender, grossSales: 0, tax: 0, deposits: 0, tips: 0, refunds: 0, net: 0, taxes: [] };
      buckets.set(key, row);
    }
    return row;
  };

  for (const txn of sales) {
    const row = rowFor(txn.createdAt, txn.providerId);
    const amount = Number(txn.amount);
    // Real stored tax for anything captured since taxAmount existed;
    // the old flat-rate back-derivation only for pre-cutover rows that
    // never had it — see LEGACY_FLAT_TAX_RATE's doc comment.
    const tax = txn.taxAmount !== null ? Number(txn.taxAmount) : amount - amount / (1 + LEGACY_FLAT_TAX_RATE);
    row.tax += tax;
    let itemised = 0;
    for (const line of txn.taxLines) {
      addTax(row, line.name, Number(line.amount));
      itemised += Number(line.amount);
    }
    if (round2(tax - itemised) !== 0) addTax(row, UNITEMISED_TAX, tax - itemised);
    row.deposits += txn.depositAmount !== null ? Number(txn.depositAmount) : 0;
    row.grossSales += amount;
    row.tips += Number(txn.tipAmount);
  }

  for (const txn of refunds) {
    const row = rowFor(txn.refundedAt!, txn.providerId);
    row.refunds += txn.refundedAmount !== null ? Number(txn.refundedAmount) : Number(txn.amount) + Number(txn.tipAmount);
  }

  return [...buckets.values()]
    .map((row) => ({
      ...row,
      grossSales: round2(row.grossSales),
      tax: round2(row.tax),
      deposits: round2(row.deposits),
      tips: round2(row.tips),
      refunds: round2(row.refunds),
      net: round2(row.grossSales + row.tips - row.refunds),
      taxes: [...(taxesByRow.get(row) ?? [])]
        .map(([name, amount]) => ({ name, amount: round2(amount) }))
        .sort((a, b) => Number(a.name === UNITEMISED_TAX) - Number(b.name === UNITEMISED_TAX) || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.tender.localeCompare(b.tender));
}

export interface ItemSalesRow {
  itemName: string;
  variantName: string;
  quantity: number;
  revenue: number;
}

/** Top items/variants by revenue and quantity, from every OrderItem belonging to a PAID tab in range. */
export async function getItemSales(from: Date, to: Date): Promise<ItemSalesRow[]> {
  const orderItems = await prisma.orderItem.findMany({
    where: { createdAt: { gte: from, lte: to }, tab: { status: "PAID" } },
    include: { variant: { include: { item: true } } },
  });

  const buckets = new Map<string, ItemSalesRow>();
  for (const oi of orderItems) {
    const key = `${oi.variant.item.name}::${oi.variant.name}`;
    const row = buckets.get(key) ?? { itemName: oi.variant.item.name, variantName: oi.variant.name, quantity: 0, revenue: 0 };
    row.quantity += 1;
    row.revenue += Number(oi.price);
    buckets.set(key, row);
  }

  return [...buckets.values()].map((row) => ({ ...row, revenue: round2(row.revenue) })).sort((a, b) => b.revenue - a.revenue);
}

export interface CashReconciliationRow {
  sessionId: string;
  openedAt: string;
  closedAt: string | null;
  staffName: string | null;
  closedByName: string | null;
  startingFloat: number;
  countedAmount: number | null;
  expectedAmount: number | null;
  overShort: number | null;
}

/** Every till session closed in range, with its reconciliation snapshot (see CashDrawerSession.overShort's doc comment on why these are snapshotted rather than recomputed here). */
export async function getCashReconciliation(from: Date, to: Date): Promise<CashReconciliationRow[]> {
  const sessions = await prisma.cashDrawerSession.findMany({
    where: { status: "CLOSED", closedAt: { gte: from, lte: to } },
    orderBy: { closedAt: "asc" },
  });

  return sessions.map((s) => ({
    sessionId: s.id,
    openedAt: s.openedAt.toISOString(),
    closedAt: s.closedAt ? s.closedAt.toISOString() : null,
    staffName: s.staffName,
    closedByName: s.closedByName,
    startingFloat: Number(s.startingFloat),
    countedAmount: s.countedAmount === null ? null : Number(s.countedAmount),
    expectedAmount: s.expectedAmount === null ? null : Number(s.expectedAmount),
    overShort: s.overShort === null ? null : Number(s.overShort),
  }));
}
