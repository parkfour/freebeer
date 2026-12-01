// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { taxLineSnapshots } from "../lib/pricing.js";
import type { TaxLine } from "../lib/taxes.js";
import type { PaymentTransaction } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import type { PaymentAdapter } from "../payments/PaymentAdapter.js";
import {
  preAuthorizeTab as ledgerPreAuthorizeTab,
  captureTransaction,
  markTabPaid,
  TabNotFoundError,
  TabNotOpenError,
} from "./paymentTransactionService.js";

export { TabNotFoundError, TabNotOpenError };

export class PreAuthDeclinedError extends Error {
  constructor(public declineReason?: string) {
    super(declineReason ?? "Card declined.");
    this.name = "PreAuthDeclinedError";
  }
}

export class NoPreAuthOnFileError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} has no pre-authorized payment to capture.`);
    this.name = "NoPreAuthOnFileError";
  }
}

export class CaptureFailedError extends Error {
  constructor(public failureReason?: string) {
    super(failureReason ?? "Payment capture failed.");
    this.name = "CaptureFailedError";
  }
}

/** Staff-initiated pre-authorization, e.g. at order time. Throws PreAuthDeclinedError if the card is declined. */
export async function preAuthorizeTab(
  adapter: PaymentAdapter,
  providerId: string,
  tabId: string,
  amount: number,
  idempotencyKey: string,
  saveCardForLaterUse = false
): Promise<PaymentTransaction> {
  const transaction = await ledgerPreAuthorizeTab(adapter, tabId, amount, providerId, idempotencyKey, saveCardForLaterUse);
  if (transaction.state === "FAILED") {
    throw new PreAuthDeclinedError(transaction.declineReason ?? undefined);
  }
  return transaction;
}

/**
 * Staff-initiated checkout: captures the tab's most recent AUTHORIZED
 * transaction (marking the tab PAID), with any tip baked into the SAME
 * capture call as an overcapture (amountToCapture = orderTotal + tip)
 * rather than a separate post-capture adjustment call.
 *
 * This isn't just a simplification — verified 2026-09-01 against a live
 * Stripe sandbox, a captured card_present PaymentIntent cannot be
 * adjusted afterward at all (Stripe rejects `amount_details[tip][amount]`
 * on an already-terminal PaymentIntent; that field is only meaningful pre-
 * capture). Stripe's own documented mechanism for "add a tip after
 * authorizing the card" (https://docs.stripe.com/terminal/features/collecting-tips/on-receipt)
 * IS exactly this: capture once, for more than the authorized amount.
 * Capped at 50% of the authorized amount (or $50, whichever is greater) —
 * comfortably above any normal tip percentage, so not enforced here.
 *
 * `orderTotal` (subtotal+tax, computed by the caller from the tab's
 * actual current order items) is what's actually captured — deliberately
 * NOT derived from `pending.amount` (the preauthorized hold). Those two
 * numbers happen to be equal in the common case (preauth placed moments
 * before checkout, for the tab's exact then-current total), but they can
 * genuinely differ once a preauth is placed earlier, at tab-open time,
 * for an owner-configured estimated hold (see VenueFeatureFlags.
 * tabOpenPolicy) — capturing `pending.amount` in that case would charge
 * the estimated hold instead of what was actually ordered.
 *
 * Looks up AUTHORIZED *or* CAPTURED so a retry — same idempotency key or
 * not, e.g. a client that never saw the first response and can't tell
 * whether it landed — resolves to the same already-resolved transaction
 * instead of failing with "no pre-auth on file" once the first attempt's
 * capture has already moved the row out of AUTHORIZED. captureTransaction
 * itself short-circuits on an already-CAPTURED row without calling the
 * adapter again, so this is safe against a genuine double-charge either way.
 */
export async function checkoutTab(
  adapter: PaymentAdapter,
  tabId: string,
  orderTotal: number,
  tax: number,
  tip: number,
  idempotencyKey: string,
  deposit = 0,
  taxLines: TaxLine[] = []
): Promise<{ transaction: PaymentTransaction; tab: Awaited<ReturnType<typeof prisma.tab.findUniqueOrThrow>> }> {
  const pending = await prisma.paymentTransaction.findFirst({
    where: { tabId, state: { in: ["AUTHORIZED", "CAPTURED"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!pending) throw new NoPreAuthOnFileError(tabId);

  const amountToCapture = orderTotal + tip;
  let transaction = await captureTransaction(adapter, pending.id, idempotencyKey, amountToCapture);
  if (transaction.state !== "CAPTURED") {
    throw new CaptureFailedError(transaction.declineReason ?? undefined);
  }
  await markTabPaid(tabId);

  // The charge itself already includes tax+deposit+tip (captured above
  // in one call, orderTotal already folds tax and deposit in) — this
  // just records the real computed split on the ledger row, for
  // receipts/reporting (see PaymentTransaction.taxAmount/depositAmount's
  // schema doc comments on why these are stored rather than
  // reconstructed later from a flat rate/venue-wide toggle).
  transaction = await prisma.paymentTransaction.update({
    where: { id: transaction.id },
    data: { tipAmount: tip, taxAmount: tax, depositAmount: deposit > 0 ? deposit : null, taxLines: { create: taxLineSnapshots(taxLines) } },
  });

  const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
  return { transaction, tab };
}
