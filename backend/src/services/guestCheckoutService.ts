// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { prisma } from "../lib/prisma.js";
import { computeSubtotal, computeDeposit, TAX_CATEGORY_INCLUDE, computeTaxBreakdown, taxLineSnapshots } from "../lib/pricing.js";
import { guestTabInclude } from "../lib/guestTabInclude.js";
import { getVenueFeatureFlags } from "./venueFeatureFlagsService.js";
import type { PaymentAdapter } from "../payments/PaymentAdapter.js";
import {
  preAuthorizeTab,
  captureTransaction,
  adjustTransactionTip,
  markTabPaid,
  TabNotFoundError,
  TabNotOpenError,
} from "./paymentTransactionService.js";

export { TabNotFoundError, TabNotOpenError };

export type TipSelection = { type: "percent"; percent: 18 | 20 | 25 } | { type: "custom"; amount: number };

export class NothingToChargeError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} has no order items to check out.`);
    this.name = "NothingToChargeError";
  }
}

export class PreAuthDeclinedError extends Error {
  constructor(public declineReason?: string) {
    super(declineReason ?? "Card declined.");
    this.name = "PreAuthDeclinedError";
  }
}

export class CaptureFailedError extends Error {
  constructor(public failureReason?: string) {
    super(failureReason ?? "Payment capture failed.");
    this.name = "CaptureFailedError";
  }
}

export function computeTipAmount(subtotal: number, selection: TipSelection): number {
  if (selection.type === "percent") {
    return Math.round(subtotal * (selection.percent / 100) * 100) / 100;
  }
  if (!Number.isFinite(selection.amount) || selection.amount < 0) {
    throw new RangeError("Custom tip amount must be a non-negative number");
  }
  return Math.round(selection.amount * 100) / 100;
}

/**
 * Guest self-checkout from the mobile portal: pre-authorizes and
 * immediately captures subtotal + tax through the WEB_WALLET adapter,
 * then applies the tip via the same post-capture tip-adjustment path
 * staff checkout uses — a one-tap flow from the guest's perspective, but
 * the same ledger mechanics underneath.
 */
export async function guestCheckoutTab(adapter: PaymentAdapter, tabId: string, tip: TipSelection, idempotencyKey: string) {
  const tab = await prisma.tab.findUnique({
    where: { id: tabId },
    include: { orderItems: { include: { variant: { include: { item: { include: { taxCategory: TAX_CATEGORY_INCLUDE } } } } } } },
  });
  if (!tab) throw new TabNotFoundError(tabId);
  if (tab.status !== "OPEN") throw new TabNotOpenError(tabId);

  const subtotal = computeSubtotal(tab.orderItems);
  if (subtotal <= 0) throw new NothingToChargeError(tabId);

  const taxes = computeTaxBreakdown(tab.orderItems);
  const tax = taxes.total;
  const { bottleDepositEnabled, bottleDepositAmount } = await getVenueFeatureFlags();
  const deposit = computeDeposit(tab.orderItems, bottleDepositEnabled ? Number(bottleDepositAmount) : 0);
  const tipAmount = computeTipAmount(subtotal, tip);
  const baseAmount = Math.round((subtotal + tax + deposit) * 100) / 100;

  const authorized = await preAuthorizeTab(adapter, tabId, baseAmount, "WEB_WALLET", idempotencyKey);
  if (authorized.state === "FAILED") {
    throw new PreAuthDeclinedError(authorized.declineReason ?? undefined);
  }

  let transaction = await captureTransaction(adapter, authorized.id, `${idempotencyKey}:capture`);
  if (transaction.state !== "CAPTURED") {
    throw new CaptureFailedError(transaction.declineReason ?? undefined);
  }
  await markTabPaid(tabId);
  transaction = await prisma.paymentTransaction.update({
    where: { id: transaction.id },
    data: { taxAmount: tax, taxLines: { create: taxLineSnapshots(taxes.lines) }, depositAmount: deposit > 0 ? deposit : null },
  });

  if (tipAmount > 0) {
    transaction = await adjustTransactionTip(adapter, transaction.id, tipAmount, `${idempotencyKey}:tip`);
  }

  // Must include the same guest-shaped orderItems/guestOrderRequests as
  // every other guest-facing Tab response — found live 2026-09-01: the
  // frontend's Tab type requires orderItems, and GuestHeader reads it
  // unconditionally to compute the bill total. A bare findUniqueOrThrow
  // here (returning orderItems: undefined) crashed the whole guest page
  // the moment this response replaced the store's tab.
  const updatedTab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId }, include: guestTabInclude });
  return { transaction, tab: updatedTab, subtotal, tax, tip: tipAmount };
}
