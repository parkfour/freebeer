// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { randomUUID } from "node:crypto";
import { Prisma, type PaymentTransaction } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { withSerializableRetry } from "../lib/serializableRetry.js";
import { withKeyedMutex } from "../lib/keyedMutex.js";
import { isPracticeSale } from "../payments/index.js";
import { computeSubtotal, computeDeposit, TAX_CATEGORY_INCLUDE, computeTaxBreakdown, taxLineSnapshots } from "../lib/pricing.js";
import { NoOpenCashDrawerSessionError } from "./cashDrawerSessionService.js";
import { getCashDrawerConfig } from "./cashDrawerConfigService.js";
import { getVenueFeatureFlags } from "./venueFeatureFlagsService.js";
import { kickDrawer } from "../printing/CashDrawerService.js";
import {
  TabNotFoundError,
  TabNotOpenError,
  InvalidTransactionStateError,
  NothingToChargeError,
  InsufficientCashTenderedError,
  NotACashTransactionError,
  SERIALIZABLE,
  markTabPaid,
  loadTransaction,
} from "./paymentTransactionCore.js";

// Cash checkout and cash refunds: drawer-backed, no card processor involved.
/**
 * Cash checkout: unlike every card-based flow above, there is no
 * processor to round-trip against, so this doesn't go through
 * PaymentAdapter/PaymentRegistry at all — a cash sale settles instantly
 * and locally, so the transaction is created straight into CAPTURED
 * rather than walking PENDING -> AUTHORIZED -> CAPTURED through
 * PaymentStateMachine one step at a time (there's no async gap between
 * those steps for cash the way there is for e.g. guest Stripe checkout).
 *
 * Requires a currently-open CashDrawerSession — cash can't be rung into a
 * till nobody's opened a float for — and appends this sale's
 * CashDrawerEvent in the exact same DB transaction that creates the
 * PaymentTransaction, so the two can never drift apart. The drawer kick
 * itself happens after that transaction commits and is best-effort (see
 * CashDrawerService.kickDrawer) — a printer that's offline shouldn't
 * un-sell a drink that's already been rung up and recorded.
 *
 * Idempotent on `idempotencyKey`: a retry that finds an existing row for
 * this key returns it directly rather than double-charging, double-
 * kicking the drawer, or double-recording the till event.
 */
export async function cashCheckoutTab(
  tabId: string,
  amountTendered: number,
  tip: number,
  idempotencyKey: string,
  staffName?: string
): Promise<{ transaction: PaymentTransaction; changeDue: number }> {
  return withKeyedMutex(`cash-checkout:${idempotencyKey}`, async () => {
    const existing = await prisma.paymentTransaction.findUnique({ where: { idempotencyKey } });
    if (existing) {
      const raw = existing.gatewayResponseRaw as { changeDue?: number } | null;
      return { transaction: existing, changeDue: raw?.changeDue ?? 0 };
    }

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
    const amount = Math.round((subtotal + tax + deposit) * 100) / 100;
    const amountDue = Math.round((amount + tip) * 100) / 100;
    const changeDue = Math.round((amountTendered - amountDue) * 100) / 100;
    if (changeDue < 0) throw new InsufficientCashTenderedError(amountTendered, amountDue);

    const providerTransactionId = `cash_${randomUUID()}`;

    const transaction = await withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const session = await tx.cashDrawerSession.findFirst({ where: { status: "OPEN" } });
        if (!session) throw new NoOpenCashDrawerSessionError();

        const created = await tx.paymentTransaction.create({
          data: {
            tabId,
            providerId: "CASH",
            practice: isPracticeSale("CASH"),
            idempotencyKey,
            amount,
            tipAmount: tip,
            taxAmount: tax,
            taxLines: { create: taxLineSnapshots(taxes.lines) },
            depositAmount: deposit > 0 ? deposit : null,
            state: "CAPTURED",
            providerTransactionId,
            gatewayResponseRaw: { amountTendered, changeDue } as Prisma.InputJsonValue,
          },
        });
        await tx.auditLedgerEntry.create({
          data: { transactionId: created.id, event: "CASH_CHECKOUT_CAPTURED", detail: { amountTendered, changeDue } },
        });
        await tx.cashDrawerEvent.create({
          data: {
            sessionId: session.id,
            type: "SALE",
            amount: amountDue,
            staffName: staffName || null,
            paymentTransactionId: created.id,
          },
        });
        return created;
      }, SERIALIZABLE)
    );

    await markTabPaid(tabId);

    const config = await getCashDrawerConfig();
    await kickDrawer(config);

    return { transaction, changeDue };
  });
}

/**
 * Refunds a captured CASH transaction — cash's counterpart to
 * refundTransaction above, but again without an adapter round-trip:
 * "refunding" cash just means handing the guest their money back from
 * the till, so this updates the ledger and pops the drawer directly.
 * Requires an open CashDrawerSession the same way cashCheckoutTab does —
 * the refund's REFUND event has to land somewhere.
 */
export async function cashRefundTransaction(transactionId: string, amount?: number): Promise<PaymentTransaction> {
  return withKeyedMutex(`refund:${transactionId}`, async () => {
    const transaction = await loadTransaction(transactionId);
    if (transaction.state === "REFUNDED") return transaction; // idempotent replay
    if (transaction.providerId !== "CASH") throw new NotACashTransactionError(transactionId);
    if (transaction.state !== "CAPTURED") {
      throw new InvalidTransactionStateError(
        `Cannot refund transaction ${transactionId}: it is ${transaction.state}, not CAPTURED.`
      );
    }

    const refundAmount = amount ?? Number(transaction.amount) + Number(transaction.tipAmount);

    const updated = await withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const session = await tx.cashDrawerSession.findFirst({ where: { status: "OPEN" } });
        if (!session) throw new NoOpenCashDrawerSessionError();

        const result = await tx.paymentTransaction.update({
          where: { id: transaction.id },
          data: { state: "REFUNDED", refundedAt: new Date(), refundedAmount: refundAmount },
        });
        await tx.auditLedgerEntry.create({
          data: { transactionId: transaction.id, event: "CASH_REFUNDED", detail: { amount: refundAmount } },
        });
        await tx.cashDrawerEvent.create({
          data: { sessionId: session.id, type: "REFUND", amount: refundAmount, paymentTransactionId: transaction.id },
        });
        return result;
      }, SERIALIZABLE)
    );

    const config = await getCashDrawerConfig();
    await kickDrawer(config);

    return updated;
  });
}
