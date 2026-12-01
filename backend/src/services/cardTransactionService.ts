// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { Prisma, type PaymentTransaction } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { withSerializableRetry } from "../lib/serializableRetry.js";
import { withKeyedMutex } from "../lib/keyedMutex.js";
import { PaymentStateMachine } from "../payments/PaymentStateMachine.js";
import type { PaymentAdapter, PaymentResult } from "../payments/PaymentAdapter.js";
import {
  InvalidTransactionStateError,
  NoSavedPaymentMethodError,
  SERIALIZABLE,
  appendAudit,
  loadTransaction,
} from "./paymentTransactionCore.js";

// A card transaction after preauth: capture, refund, tip adjustment, late tip.
/**
 * Captures a previously-authorized transaction. Idempotent the same way
 * as preAuthorizeTab: a repeated call with a key already recorded as
 * CAPTURED/FAILED for this row returns without re-calling the adapter (the
 * per-row idempotencyKey covers the *transaction's own* create/preauth
 * key; capture/refund/tip calls pass their own separate idempotency keys
 * straight through to the adapter, which is what actually prevents a
 * duplicate capture at the processor if our own state update never lands).
 */
export async function captureTransaction(
  adapter: PaymentAdapter,
  transactionId: string,
  idempotencyKey: string,
  amountToCapture?: number
): Promise<PaymentTransaction> {
  // Serializes concurrent capture attempts against this *specific*
  // transaction, regardless of what idempotency key each one used — the
  // per-key dedup on the adapter/processor side only protects a retry
  // that reuses the same key; a concurrent attempt with a *different*
  // key would otherwise both read AUTHORIZED before either writes, and
  // both genuinely call the processor. See keyedMutex.ts.
  return withKeyedMutex(`capture:${transactionId}`, async () => {
    const transaction = await loadTransaction(transactionId);
    if (transaction.state === "CAPTURED") return transaction; // idempotent replay
    if (transaction.state !== "AUTHORIZED") {
      throw new InvalidTransactionStateError(
        `Cannot capture transaction ${transactionId}: it is ${transaction.state}, not AUTHORIZED.`
      );
    }
    if (!transaction.providerTransactionId) {
      throw new InvalidTransactionStateError(`Transaction ${transactionId} has no providerTransactionId to capture.`);
    }

    let result: PaymentResult;
    try {
      result = await adapter.capture({ providerTransactionId: transaction.providerTransactionId, amountToCapture, idempotencyKey });
    } catch (err) {
      await appendAudit(transaction.id, "CAPTURE_NETWORK_ERROR", { error: err instanceof Error ? err.message : String(err) });
      throw err;
    }

    const sm = new PaymentStateMachine(transaction.state);
    sm.send({ type: result.success ? "CAPTURE_SUCCEEDED" : "CAPTURE_FAILED" });

    return withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const updated = await tx.paymentTransaction.update({
          where: { id: transaction.id },
          data: {
            state: sm.getState(),
            declineReason: result.declineReason,
            gatewayResponseRaw: (result.raw ?? null) as Prisma.InputJsonValue,
          },
        });
        await tx.auditLedgerEntry.create({
          data: {
            transactionId: transaction.id,
            event: result.success ? "CAPTURED" : "CAPTURE_FAILED",
            detail: result as unknown as Prisma.InputJsonValue,
          },
        });
        return updated;
      }, SERIALIZABLE)
    );
  });
}

/**
 * Refunds a captured transaction. Requires CAPTURED — refunding a
 * pending/failed/already-refunded transaction is rejected.
 *
 * `amount` omitted always resolves to the transaction's full captured
 * total before reaching the adapter — verified 2026-09-01 live against
 * Square, whose RefundPayment requires amount_money outright (no
 * "omit for a full refund" the way Stripe's API allows). Passing an
 * explicit amount works identically for every adapter, so this is the
 * provider-agnostic fix rather than a Square-specific branch.
 */
export async function refundTransaction(
  adapter: PaymentAdapter,
  transactionId: string,
  amount: number | undefined,
  idempotencyKey: string
): Promise<PaymentTransaction> {
  return withKeyedMutex(`refund:${transactionId}`, async () => {
    const transaction = await loadTransaction(transactionId);
    if (transaction.state === "REFUNDED") return transaction; // idempotent replay
    if (transaction.state !== "CAPTURED") {
      throw new InvalidTransactionStateError(
        `Cannot refund transaction ${transactionId}: it is ${transaction.state}, not CAPTURED.`
      );
    }
    if (!transaction.providerTransactionId) {
      throw new InvalidTransactionStateError(`Transaction ${transactionId} has no providerTransactionId to refund.`);
    }

    const refundAmount = amount ?? Number(transaction.amount) + Number(transaction.tipAmount);
    const result = await adapter.refund({ providerTransactionId: transaction.providerTransactionId, amount: refundAmount, idempotencyKey });

    if (!result.success) {
      await appendAudit(transaction.id, "REFUND_FAILED", result as unknown as Record<string, unknown>);
      throw new InvalidTransactionStateError(result.declineReason ?? "Refund failed at the processor.");
    }

    const sm = new PaymentStateMachine(transaction.state);
    sm.send({ type: "REFUND_SUCCEEDED" });

    return withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const updated = await tx.paymentTransaction.update({
          where: { id: transaction.id },
          data: {
            state: sm.getState(),
            gatewayResponseRaw: (result.raw ?? null) as Prisma.InputJsonValue,
            refundedAt: new Date(),
            refundedAmount: refundAmount,
          },
        });
        await tx.auditLedgerEntry.create({
          data: { transactionId: transaction.id, event: "REFUNDED", detail: result as unknown as Prisma.InputJsonValue },
        });
        return updated;
      }, SERIALIZABLE)
    );
  });
}

/**
 * Adjusts the tip on an already-captured transaction (e.g. a guest bumps
 * the tip after the tab closed). Only legal once CAPTURED — the ledger's
 * `state` doesn't change, just `tipAmount`, with a dedicated audit entry
 * recording the adjustment.
 */
export async function adjustTransactionTip(
  adapter: PaymentAdapter,
  transactionId: string,
  newTipAmount: number,
  idempotencyKey: string
): Promise<PaymentTransaction> {
  if (!(newTipAmount >= 0)) {
    throw new RangeError("newTipAmount must not be negative");
  }
  return withKeyedMutex(`tip:${transactionId}`, async () => {
    const transaction = await loadTransaction(transactionId);
    if (transaction.state !== "CAPTURED") {
      throw new InvalidTransactionStateError(
        `Cannot adjust tip on transaction ${transactionId}: it is ${transaction.state}, not CAPTURED.`
      );
    }
    if (!transaction.providerTransactionId) {
      throw new InvalidTransactionStateError(`Transaction ${transactionId} has no providerTransactionId.`);
    }

    const result = await adapter.adjustTip({
      providerTransactionId: transaction.providerTransactionId,
      tipAmount: newTipAmount,
      idempotencyKey,
    });

    if (!result.success) {
      await appendAudit(transaction.id, "TIP_ADJUSTMENT_FAILED", result as unknown as Record<string, unknown>);
      throw new InvalidTransactionStateError(result.declineReason ?? "Tip adjustment failed at the processor.");
    }

    return withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const previousTip = transaction.tipAmount;
        const updated = await tx.paymentTransaction.update({
          where: { id: transaction.id },
          data: { tipAmount: newTipAmount, gatewayResponseRaw: (result.raw ?? null) as Prisma.InputJsonValue },
        });
        await tx.auditLedgerEntry.create({
          data: {
            transactionId: transaction.id,
            event: "TIP_ADJUSTED",
            detail: { previousTip: previousTip.toString(), newTip: newTipAmount },
          },
        });
        return updated;
      }, SERIALIZABLE)
    );
  });
}

/**
 * Charges a card saved at checkout time (see preAuthorizeTab's
 * saveCardForLaterUse) as a brand-new, separate PaymentTransaction — e.g.
 * a guest calls back and asks to add a tip after their tab already
 * closed. This is NOT a mutation of the original transaction (Stripe has
 * no such mechanism for a settled card_present charge — see
 * StripeTerminalAdapter's class doc comment); it's its own charge with
 * its own idempotency key and its own run through the state machine,
 * linked back via `parentTransactionId` purely for the UI/audit trail.
 *
 * Requires the original transaction to be CAPTURED (not just AUTHORIZED,
 * and not already REFUNDED) and to actually carry a saved card — neither
 * is guaranteed even when saveCardForLaterUse was requested (the guest
 * may have declined, or the provider may not have returned one).
 */
export async function chargeLateTip(
  adapter: PaymentAdapter,
  originalTransactionId: string,
  tipAmount: number,
  idempotencyKey: string
): Promise<PaymentTransaction> {
  const original = await loadTransaction(originalTransactionId);
  if (original.state !== "CAPTURED") {
    throw new InvalidTransactionStateError(
      `Cannot charge a late tip on transaction ${originalTransactionId}: it is ${original.state}, not CAPTURED.`
    );
  }
  const providerCustomerId = original.providerCustomerId;
  const savedPaymentMethodId = original.savedPaymentMethodId;
  if (!providerCustomerId || !savedPaymentMethodId) {
    throw new NoSavedPaymentMethodError(originalTransactionId);
  }

  let transaction = await withSerializableRetry(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.paymentTransaction.findUnique({ where: { idempotencyKey } });
      if (existing) return existing;

      const created = await tx.paymentTransaction.create({
        data: {
          tabId: original.tabId,
          providerId: original.providerId,
          practice: original.practice,
          amount: 0,
          tipAmount,
          idempotencyKey,
          parentTransactionId: original.id,
          state: "PENDING",
        },
      });
      await tx.auditLedgerEntry.create({
        data: { transactionId: created.id, event: "LATE_TIP_REQUESTED", detail: { tipAmount, parentTransactionId: original.id } },
      });
      return created;
    }, SERIALIZABLE)
  );

  if (transaction.state !== "PENDING") {
    return transaction; // idempotent replay of an already-resolved late tip
  }

  let result: PaymentResult;
  try {
    result = await adapter.chargeSavedPaymentMethod({ providerCustomerId, savedPaymentMethodId, amount: tipAmount, idempotencyKey });
  } catch (err) {
    await appendAudit(transaction.id, "LATE_TIP_NETWORK_ERROR", { error: err instanceof Error ? err.message : String(err) });
    throw err;
  }

  // A saved-card charge confirms and captures in one off-session,
  // card-not-present Stripe call — but this ledger still models it as the
  // same two-step AUTHORIZE-then-CAPTURE transition every other
  // transaction goes through, so its history stays consistent.
  const sm = new PaymentStateMachine(transaction.state);
  sm.send({ type: result.success ? "AUTHORIZE_SUCCEEDED" : "AUTHORIZE_FAILED" });
  if (result.success) {
    sm.send({ type: "CAPTURE_SUCCEEDED" });
  }

  return withSerializableRetry(() =>
    prisma.$transaction(async (tx) => {
      const updated = await tx.paymentTransaction.update({
        where: { id: transaction.id },
        data: {
          state: sm.getState(),
          providerTransactionId: result.providerTransactionId,
          declineReason: result.declineReason,
          gatewayResponseRaw: (result.raw ?? null) as Prisma.InputJsonValue,
        },
      });
      await tx.auditLedgerEntry.create({
        data: {
          transactionId: transaction.id,
          event: result.success ? "LATE_TIP_CAPTURED" : "LATE_TIP_DECLINED",
          detail: result as unknown as Prisma.InputJsonValue,
        },
      });
      return updated;
    }, SERIALIZABLE)
  );
}
