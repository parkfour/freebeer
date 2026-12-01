// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { Prisma, type PaymentTransaction } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { withSerializableRetry } from "../lib/serializableRetry.js";
import { PaymentStateMachine } from "../payments/PaymentStateMachine.js";
import { isPracticeSale } from "../payments/index.js";
import type { PaymentAdapter, PaymentResult } from "../payments/PaymentAdapter.js";
import { NoOpenCashDrawerSessionError } from "./cashDrawerSessionService.js";
import { emitTabStatusChanged } from "../sockets/io.js";

// Shared by the payment transaction modules: error types, the audit log,
// tab settlement, and preauthorization. Import the public API from
// paymentTransactionService.ts rather than from here.
export { NoOpenCashDrawerSessionError };

export class TabNotFoundError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} not found.`);
    this.name = "TabNotFoundError";
  }
}

export class TabNotOpenError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} is not open.`);
    this.name = "TabNotOpenError";
  }
}

export class TransactionNotFoundError extends Error {
  constructor(public transactionId: string) {
    super(`Payment transaction ${transactionId} not found.`);
    this.name = "TransactionNotFoundError";
  }
}

export class InvalidTransactionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTransactionStateError";
  }
}

export class NoSavedPaymentMethodError extends Error {
  constructor(public transactionId: string) {
    super(`Transaction ${transactionId} has no saved card to charge (the guest never consented at checkout, or the provider didn't save one).`);
    this.name = "NoSavedPaymentMethodError";
  }
}

export class NothingToChargeError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} has no order items to charge for.`);
    this.name = "NothingToChargeError";
  }
}

export class InsufficientCashTenderedError extends Error {
  constructor(public amountTendered: number, public amountDue: number) {
    super(`Amount tendered ($${amountTendered.toFixed(2)}) is less than the amount due ($${amountDue.toFixed(2)}).`);
    this.name = "InsufficientCashTenderedError";
  }
}

export class NotACashTransactionError extends Error {
  constructor(public transactionId: string) {
    super(`Transaction ${transactionId} was not a cash sale.`);
    this.name = "NotACashTransactionError";
  }
}

export const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable };

export async function appendAudit(transactionId: string, event: string, detail: unknown): Promise<void> {
  await prisma.auditLedgerEntry.create({
    data: { transactionId, event, detail: (detail ?? null) as Prisma.InputJsonValue },
  });
}

/**
 * Marks a tab PAID — a no-op if it already is, so callers can call this
 * unconditionally on every successful-capture path (including idempotent
 * replays) without clobbering `closedAt` on a retry. Deliberately NOT
 * called automatically inside captureTransaction: a single captured
 * transaction doesn't necessarily mean the *tab's* full balance is
 * settled — see splitCheckoutTab, where several transactions must all
 * succeed before the tab as a whole is paid.
 */
export async function markTabPaid(tabId: string): Promise<void> {
  const { count } = await prisma.tab.updateMany({
    where: { id: tabId, status: { not: "PAID" } },
    data: { status: "PAID", closedAt: new Date() },
  });
  if (count === 0) return;
  // Emitted here, at the one place every close path routes through, not
  // per caller — the guest (non-Stripe) checkout path never emitted at
  // all, so a guest closing their own tab left it showing OPEN on the
  // bartender rail until a manual reload. Skipped on an idempotent replay
  // (count === 0) so a retry doesn't re-announce a tab that was already closed.
  const tab = await prisma.tab.findUnique({ where: { id: tabId }, select: { tableNumber: true } });
  emitTabStatusChanged({ tabId, tableNumber: tab?.tableNumber, status: "PAID" });
}

/**
 * Idempotently gets-or-creates the PENDING ledger row for this
 * idempotency key, in its own short, serializable transaction — separate
 * from the adapter call that follows, because holding a DB transaction
 * open across a slow/unreliable network call to a payment processor is
 * exactly the kind of thing that causes lock contention and timeouts in
 * production. This is also what makes the "crash between processor auth
 * and DB save" scenario real: if the process dies after the adapter call
 * below but before the *second* transaction (the one that records the
 * outcome), this row is left behind exactly as PENDING, and a retry with
 * the same key resumes from here rather than silently losing track of
 * whether a charge happened.
 */
async function getOrCreatePendingTransaction(
  tabId: string,
  providerId: string,
  amount: number,
  idempotencyKey: string
): Promise<PaymentTransaction> {
  return withSerializableRetry(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.paymentTransaction.findUnique({ where: { idempotencyKey } });
      if (existing) return existing;

      const tab = await tx.tab.findUnique({ where: { id: tabId } });
      if (!tab) throw new TabNotFoundError(tabId);
      if (tab.status !== "OPEN") throw new TabNotOpenError(tabId);

      const created = await tx.paymentTransaction.create({
        data: { tabId, providerId, amount, idempotencyKey, state: "PENDING", practice: isPracticeSale(providerId) },
      });
      await tx.auditLedgerEntry.create({
        data: { transactionId: created.id, event: "PREAUTH_REQUESTED", detail: { amount, providerId } },
      });
      return created;
    }, SERIALIZABLE)
  );
}

/**
 * Pre-authorizes a tab through the given adapter. Idempotent on
 * `idempotencyKey`: a retry with the same key that already reached a
 * terminal outcome (AUTHORIZED/FAILED) returns that result directly
 * without calling the adapter again; a retry that finds its own row still
 * PENDING (the crash-mid-flight case) safely re-calls the adapter with
 * the *same* key, relying on the adapter/processor's own idempotency
 * support to avoid a duplicate charge.
 */
export async function preAuthorizeTab(
  adapter: PaymentAdapter,
  tabId: string,
  amount: number,
  providerId: string,
  idempotencyKey: string,
  saveCardForLaterUse = false
): Promise<PaymentTransaction> {
  let transaction = await getOrCreatePendingTransaction(tabId, providerId, amount, idempotencyKey);

  if (transaction.state !== "PENDING") {
    return transaction; // Already resolved by a prior attempt — pure idempotent replay, no adapter call.
  }

  let result: PaymentResult;
  try {
    result = await adapter.preAuthorize({ amount, idempotencyKey, saveCardForLaterUse });
  } catch (err) {
    await appendAudit(transaction.id, "PREAUTH_NETWORK_ERROR", { error: err instanceof Error ? err.message : String(err) });
    throw err;
  }

  const sm = new PaymentStateMachine(transaction.state);
  sm.send({ type: result.success ? "AUTHORIZE_SUCCEEDED" : "AUTHORIZE_FAILED" });

  transaction = await withSerializableRetry(() =>
    prisma.$transaction(async (tx) => {
      const updated = await tx.paymentTransaction.update({
        where: { id: transaction.id },
        data: {
          state: sm.getState(),
          providerTransactionId: result.providerTransactionId,
          declineReason: result.declineReason,
          gatewayResponseRaw: (result.raw ?? null) as Prisma.InputJsonValue,
          // The compliance record: recorded whenever consent was actually
          // requested, regardless of whether the provider ended up saving
          // a card — the guest's agreement happened either way.
          cardSaveConsentGiven: saveCardForLaterUse,
          cardSaveConsentAt: saveCardForLaterUse ? new Date() : undefined,
          providerCustomerId: result.providerCustomerId,
          savedPaymentMethodId: result.savedPaymentMethodId,
        },
      });
      await tx.auditLedgerEntry.create({
        data: {
          transactionId: transaction.id,
          event: result.success ? "PREAUTH_APPROVED" : "PREAUTH_DECLINED",
          detail: result as unknown as Prisma.InputJsonValue,
        },
      });
      if (result.success && result.cardLastFour) {
        await tx.tab.update({ where: { id: tabId }, data: { cardLastFour: result.cardLastFour } });
      }
      return updated;
    }, SERIALIZABLE)
  );

  return transaction;
}

export async function loadTransaction(transactionId: string): Promise<PaymentTransaction> {
  const transaction = await prisma.paymentTransaction.findUnique({ where: { id: transactionId } });
  if (!transaction) throw new TransactionNotFoundError(transactionId);
  return transaction;
}
