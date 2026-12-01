// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { Router, type Request, type Response } from "express";
import { prisma } from "../lib/prisma.js";
import { TabNotFoundError, TabNotOpenError as PaymentTabNotOpenError } from "../services/paymentService.js";
import {
  splitCheckoutTab,
  splitCheckoutCardShare,
  splitCheckoutCashShare,
  InsufficientCashTenderedError,
  NoOpenCashDrawerSessionError,
} from "../services/paymentTransactionService.js";
import { getStaffPaymentAdapter, getActiveProviderId } from "../payments/index.js";
import { requireIdempotencyKey } from "./idempotency.js";
import { tabInclude } from "./tabShared.js";

// Splitting a tab's bill into equal shares, each settled by card or cash.
// Mounted under /api/tabs by tabs.ts.
export const tabSplitCheckoutRouter = Router();
/**
 * Splits a tab's total across `shareCount` separately-charged cards
 * (e.g. four friends each paying for their own share) — each share is
 * pre-authorized and captured independently through splitCheckoutTab,
 * which balances the shares to the exact cent regardless of how
 * unevenly the total divides, and only marks the tab PAID once every
 * share has actually captured. A declined share doesn't block the
 * others; inspect each transaction's own `state` in the response.
 */
tabSplitCheckoutRouter.post("/:id/split-checkout", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;

  const { amount, shareCount } = req.body as { amount?: unknown; shareCount?: unknown };
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: "amount must be a positive number" });
  }
  if (typeof shareCount !== "number" || !Number.isInteger(shareCount) || shareCount <= 0) {
    return res.status(400).json({ error: "shareCount must be a positive integer" });
  }

  try {
    const adapter = await getStaffPaymentAdapter();
    const transactions = await splitCheckoutTab(
      adapter,
      req.params.id,
      amount,
      shareCount,
      getActiveProviderId(),
      idempotencyKey
    );
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: req.params.id }, include: tabInclude });
    res.status(200).json({ tab, transactions });
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PaymentTabNotOpenError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

/**
 * Validates the {amount, shareCount, shareIndex, retryAttempt} body shared
 * by both per-share split routes below — same amount/shareCount checks as
 * the bulk /split-checkout route above, plus shareIndex/retryAttempt range
 * checks neither of those needs. `retryAttempt` defaults to 0 (a share's
 * first attempt) — a caller retrying a declined/failed share increments it
 * so the resulting idempotency key is genuinely fresh (see
 * isSplitFullySettled's doc comment in paymentTransactionService.ts for
 * why a retry can never safely reuse the same key). Returns the parsed
 * values, or writes a 400 and returns null.
 */
function parseSplitShareBody(
  req: Request,
  res: Response
): { amount: number; shareCount: number; shareIndex: number; retryAttempt: number } | null {
  const { amount, shareCount, shareIndex, retryAttempt } = req.body as {
    amount?: unknown;
    shareCount?: unknown;
    shareIndex?: unknown;
    retryAttempt?: unknown;
  };
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    res.status(400).json({ error: "amount must be a positive number" });
    return null;
  }
  if (typeof shareCount !== "number" || !Number.isInteger(shareCount) || shareCount <= 0) {
    res.status(400).json({ error: "shareCount must be a positive integer" });
    return null;
  }
  if (typeof shareIndex !== "number" || !Number.isInteger(shareIndex) || shareIndex < 0 || shareIndex >= shareCount) {
    res.status(400).json({ error: "shareIndex must be an integer between 0 and shareCount - 1" });
    return null;
  }
  if (retryAttempt !== undefined && (typeof retryAttempt !== "number" || !Number.isInteger(retryAttempt) || retryAttempt < 0)) {
    res.status(400).json({ error: "retryAttempt must be a non-negative integer" });
    return null;
  }
  return { amount, shareCount, shareIndex, retryAttempt: typeof retryAttempt === "number" ? retryAttempt : 0 };
}

/**
 * Settles exactly one share of a per-share, mixed-tender split by card —
 * the counterpart to /split-checkout above, but driven one request at a
 * time (by a caller offering a card/cash choice per share, e.g.
 * SplitCheckoutStepper.tsx) instead of settling every share in one call.
 * All shareCount calls of one split reuse the SAME Idempotency-Key header
 * value — the one deliberate exception to this app's usual "fresh key per
 * attempt" rule, since together they form one logical split operation.
 */
tabSplitCheckoutRouter.post("/:id/split-checkout/card-share", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;
  const parsed = parseSplitShareBody(req, res);
  if (!parsed) return;

  try {
    const adapter = await getStaffPaymentAdapter();
    const transaction = await splitCheckoutCardShare(
      adapter,
      req.params.id,
      parsed.amount,
      parsed.shareCount,
      parsed.shareIndex,
      parsed.retryAttempt,
      getActiveProviderId(),
      idempotencyKey
    );
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: req.params.id }, include: tabInclude });
    res.status(200).json({ tab, transaction });
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PaymentTabNotOpenError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

/** Cash counterpart to /split-checkout/card-share — see its doc comment above. */
tabSplitCheckoutRouter.post("/:id/split-checkout/cash-share", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;
  const parsed = parseSplitShareBody(req, res);
  if (!parsed) return;

  const { amountTendered, staffName } = req.body as { amountTendered?: unknown; staffName?: unknown };
  if (typeof amountTendered !== "number" || !Number.isFinite(amountTendered) || amountTendered < 0) {
    return res.status(400).json({ error: "amountTendered must be a non-negative number" });
  }

  try {
    const { transaction, changeDue } = await splitCheckoutCashShare(
      req.params.id,
      parsed.amount,
      parsed.shareCount,
      parsed.shareIndex,
      parsed.retryAttempt,
      amountTendered,
      idempotencyKey,
      typeof staffName === "string" ? staffName : undefined
    );
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: req.params.id }, include: tabInclude });
    res.status(200).json({ tab, transaction, changeDue });
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PaymentTabNotOpenError) return res.status(409).json({ error: err.message });
    if (err instanceof InsufficientCashTenderedError) return res.status(400).json({ error: err.message });
    if (err instanceof NoOpenCashDrawerSessionError) return res.status(409).json({ error: err.message });
    throw err;
  }
});
