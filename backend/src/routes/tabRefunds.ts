// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import {
  refundTransaction,
  chargeLateTip,
  cashRefundTransaction,
  TransactionNotFoundError,
  InvalidTransactionStateError,
  NoSavedPaymentMethodError,
  NoOpenCashDrawerSessionError,
  NotACashTransactionError,
} from "../services/paymentTransactionService.js";
import { getStaffPaymentAdapter } from "../payments/index.js";
import { requireIdempotencyKey } from "./idempotency.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

// After-the-fact money movements on a settled tab: refunds and late tips.
// Both privilege-gated. Mounted under /api/tabs by tabs.ts.
export const tabRefundsRouter = Router();
/**
 * Refunds a captured payment transaction — a privileged, exception-only
 * operation, not a routine checkout path. Scoped to one specific
 * transaction (not "the tab" as a whole) because a split-bill tab can
 * have several PaymentTransactions, and a refund has to target one of
 * them. Delegates entirely to the already-built, already-tested
 * refundTransaction (paymentTransactionService.ts) — this route is just
 * the first thing that reaches it.
 */
tabRefundsRouter.post<{ tabId: string; transactionId: string }>(
  "/:tabId/transactions/:transactionId/refund",
  requirePrivilege(PRIVILEGE_KEYS.REFUND, { action: "refund_transaction", targetType: "PaymentTransaction", targetIdParam: "transactionId" }),
  async (req, res) => {
    const idempotencyKey = requireIdempotencyKey(req, res);
    if (!idempotencyKey) return;

    // `reason` is accepted but not yet persisted anywhere (no frontend
    // surfaces it yet) — reserved for the PrivilegedActionLog's `detail`
    // once one does.
    const { amount } = req.body as { amount?: unknown; reason?: unknown };
    if (amount !== undefined && (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0)) {
      return res.status(400).json({ error: "amount, if provided, must be a positive number" });
    }

    try {
      // A CASH transaction never went through PaymentRegistry (see
      // cashCheckoutTab's doc comment) — refunding it has to go through
      // cashRefundTransaction too, not getStaffPaymentAdapter()'s single
      // venue-wide *card* provider, or this would call e.g. Stripe's
      // refund API with a providerTransactionId that only ever existed
      // locally. Every other providerId keeps using the existing adapter
      // path unchanged.
      const existing = await prisma.paymentTransaction.findUnique({ where: { id: req.params.transactionId } });
      if (!existing) return res.status(404).json({ error: `Payment transaction ${req.params.transactionId} not found.` });

      const transaction =
        existing.providerId === "CASH"
          ? await cashRefundTransaction(req.params.transactionId, typeof amount === "number" ? amount : undefined)
          : await refundTransaction(
              await getStaffPaymentAdapter(),
              req.params.transactionId,
              typeof amount === "number" ? amount : undefined,
              idempotencyKey
            );
      res.status(200).json(transaction);
    } catch (err) {
      if (err instanceof TransactionNotFoundError) return res.status(404).json({ error: err.message });
      if (err instanceof InvalidTransactionStateError) return res.status(409).json({ error: err.message });
      if (err instanceof NotACashTransactionError) return res.status(409).json({ error: err.message });
      if (err instanceof NoOpenCashDrawerSessionError) return res.status(409).json({ error: err.message });
      throw err;
    }
  }
);

/**
 * Charges a guest's saved card again to add a tip after their tab already
 * closed — only possible when the guest consented to saving the card at
 * checkout (see preauth's saveCardForLaterUse). A genuinely new, separate
 * charge (Stripe has no mechanism to adjust an already-settled card_present
 * charge — see StripeTerminalAdapter), not a mutation of the original
 * transaction; delegates entirely to chargeLateTip.
 */
tabRefundsRouter.post<{ tabId: string; transactionId: string }>(
  "/:tabId/transactions/:transactionId/late-tip",
  requirePrivilege(PRIVILEGE_KEYS.CHARGE_LATE_TIP, { action: "charge_late_tip", targetType: "PaymentTransaction", targetIdParam: "transactionId" }),
  async (req, res) => {
    const idempotencyKey = requireIdempotencyKey(req, res);
    if (!idempotencyKey) return;

    const { amount } = req.body as { amount?: unknown };
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: "amount must be a positive number" });
    }

    try {
      const adapter = await getStaffPaymentAdapter();
      const transaction = await chargeLateTip(adapter, req.params.transactionId, amount, idempotencyKey);
      if (transaction.state !== "CAPTURED") {
        return res.status(402).json({ error: transaction.declineReason ?? "The saved card was declined.", declineReason: transaction.declineReason });
      }
      res.status(200).json(transaction);
    } catch (err) {
      if (err instanceof TransactionNotFoundError) return res.status(404).json({ error: err.message });
      if (err instanceof NoSavedPaymentMethodError) return res.status(409).json({ error: err.message });
      if (err instanceof InvalidTransactionStateError) return res.status(409).json({ error: err.message });
      throw err;
    }
  }
);
