// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { randomUUID } from "node:crypto";
import { Prisma, type PaymentTransaction } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { withSerializableRetry } from "../lib/serializableRetry.js";
import { withKeyedMutex } from "../lib/keyedMutex.js";
import { splitAmountIntoShares } from "../payments/split.js";
import { isPracticeSale } from "../payments/index.js";
import type { PaymentAdapter } from "../payments/PaymentAdapter.js";
import { NoOpenCashDrawerSessionError } from "./cashDrawerSessionService.js";
import { getCashDrawerConfig } from "./cashDrawerConfigService.js";
import { kickDrawer } from "../printing/CashDrawerService.js";
import { getVenueFeatureFlags } from "./venueFeatureFlagsService.js";
import { computeDeposit, computeTaxBreakdown, taxLineSnapshots, TAX_CATEGORY_INCLUDE } from "../lib/pricing.js";
import {
  TabNotFoundError,
  TabNotOpenError,
  InsufficientCashTenderedError,
  SERIALIZABLE,
  markTabPaid,
  preAuthorizeTab,
} from "./paymentTransactionCore.js";
import { captureTransaction } from "./cardTransactionService.js";

// Settling one tab as several equal shares, each by card or cash.

/**
 * This share's slice of the tab's tax and bottle deposit, for its payment
 * row, so reports and the daily close see split payments' tax like any
 * other. Each tax line is split on its own with splitAmountIntoShares, so
 * across all shares every tax (and the deposit) adds back up to exactly
 * what the whole tab would have recorded.
 */
async function shareCharges(tabId: string, shareCount: number, shareIndex: number) {
  const tab = await prisma.tab.findUnique({
    where: { id: tabId },
    include: { orderItems: { include: { variant: { include: { item: { include: { taxCategory: TAX_CATEGORY_INCLUDE } } } } } } },
  });
  if (!tab) throw new TabNotFoundError(tabId);
  const slice = (total: number) => (total > 0 ? splitAmountIntoShares(total, shareCount)[shareIndex] : 0);

  const lines = computeTaxBreakdown(tab.orderItems)
    .lines.map((line) => ({ ...line, amount: slice(line.amount) }))
    .filter((line) => line.amount !== 0);
  const { bottleDepositEnabled, bottleDepositAmount } = await getVenueFeatureFlags();
  const deposit = slice(computeDeposit(tab.orderItems, bottleDepositEnabled ? Number(bottleDepositAmount) : 0));
  return {
    taxAmount: Math.round(lines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100,
    taxLines: { create: taxLineSnapshots(lines) },
    depositAmount: deposit > 0 ? deposit : null,
  };
}

/** Records a captured card share's tax/deposit once; an idempotent replay finds it already recorded. */
async function recordShareCharges(transaction: PaymentTransaction, shareCount: number, shareIndex: number): Promise<PaymentTransaction> {
  if (transaction.state !== "CAPTURED" || transaction.taxAmount !== null) return transaction;
  return prisma.paymentTransaction.update({
    where: { id: transaction.id },
    data: await shareCharges(transaction.tabId, shareCount, shareIndex),
  });
}
/**
 * Splits a tab's total across `shareCount` separate payment transactions,
 * each pre-authorized and captured independently through the given
 * adapter — e.g. four friends each paying for their own card. Shares are
 * computed with splitAmountIntoShares so they sum to EXACTLY the total,
 * down to the cent, regardless of how unevenly it divides.
 */
export async function splitCheckoutTab(
  adapter: PaymentAdapter,
  tabId: string,
  totalAmount: number,
  shareCount: number,
  providerId: string,
  idempotencyKeyPrefix: string
): Promise<PaymentTransaction[]> {
  const shares = splitAmountIntoShares(totalAmount, shareCount);

  const transactions: PaymentTransaction[] = [];
  for (let i = 0; i < shares.length; i++) {
    const idempotencyKey = `${idempotencyKeyPrefix}:${i}`;
    const authorized = await preAuthorizeTab(adapter, tabId, shares[i], providerId, idempotencyKey);
    if (authorized.state !== "AUTHORIZED") {
      transactions.push(authorized);
      continue; // A declined share doesn't block the others — caller inspects each result.
    }
    const captured = await captureTransaction(adapter, authorized.id, `${idempotencyKey}:capture`);
    transactions.push(await recordShareCharges(captured, shares.length, i));
  }

  // The tab as a whole is only PAID once every share has actually been
  // captured — a partially-declined split leaves the tab OPEN so staff
  // can retry just the failed share(s) rather than re-running the whole
  // split.
  if (transactions.every((t) => t.state === "CAPTURED")) {
    await markTabPaid(tabId);
  }
  return transactions;
}

/**
 * True once every share (index 0..shareCount-1) of a split identified by
 * `idempotencyKeyPrefix` has at least one CAPTURED PaymentTransaction.
 * Shared by splitCheckoutCardShare and splitCheckoutCashShare below so a
 * mixed cash/card split only marks the tab PAID once every share —
 * regardless of which tender settled it, and regardless of how many
 * declined/insufficient attempts it took — has actually landed.
 *
 * Deliberately matches by PREFIX (`${idempotencyKeyPrefix}:${shareIndex}:`),
 * not an exact key: a declined/insufficient attempt is a TERMINAL
 * idempotency-key outcome (preAuthorizeTab permanently caches a FAILED
 * result under the exact key it was called with — see "Card Decline &
 * Recovery" in paymentTransactionService.test.ts), so retrying a share
 * after a decline must use a genuinely fresh key, never the failed one.
 * splitCheckoutCardShare/splitCheckoutCashShare key each attempt
 * `${prefix}:${shareIndex}:${retryAttempt}` for exactly this reason — an
 * exact-key lookup here would only ever see the FIRST attempt of each
 * share, not whichever attempt actually captured.
 */
async function isSplitFullySettled(idempotencyKeyPrefix: string, shareCount: number): Promise<boolean> {
  const rows = await prisma.paymentTransaction.findMany({
    where: { idempotencyKey: { startsWith: `${idempotencyKeyPrefix}:` }, state: "CAPTURED" },
    select: { idempotencyKey: true },
  });
  const settledShareIndices = new Set(
    rows.map((r) => Number(r.idempotencyKey!.slice(idempotencyKeyPrefix.length + 1).split(":")[0]))
  );
  return settledShareIndices.size === shareCount;
}

/**
 * Settles exactly one share of a per-share, mixed-tender split — the
 * counterpart to splitCheckoutTab's all-at-once loop, but driven one
 * request at a time so a caller can offer a card/cash choice per share
 * (see splitCheckoutCashShare for the cash counterpart). `amount` is the
 * split's whole total, sliced the same way splitCheckoutTab slices it
 * (splitAmountIntoShares); only the resulting per-share amount is ever
 * actually charged. A declined share is returned, not thrown — same
 * "caller inspects state" convention as splitCheckoutTab. `retryAttempt`
 * (0 for a share's first attempt, incremented by the caller on each
 * retry of that same share) keeps a retry's idempotency key genuinely
 * fresh — see isSplitFullySettled's doc comment for why.
 */
export async function splitCheckoutCardShare(
  adapter: PaymentAdapter,
  tabId: string,
  amount: number,
  shareCount: number,
  shareIndex: number,
  retryAttempt: number,
  providerId: string,
  idempotencyKeyPrefix: string
): Promise<PaymentTransaction> {
  const shareAmount = splitAmountIntoShares(amount, shareCount)[shareIndex];
  const idempotencyKey = `${idempotencyKeyPrefix}:${shareIndex}:${retryAttempt}`;

  const authorized = await preAuthorizeTab(adapter, tabId, shareAmount, providerId, idempotencyKey);
  if (authorized.state !== "AUTHORIZED") {
    return authorized;
  }
  const captured = await recordShareCharges(
    await captureTransaction(adapter, authorized.id, `${idempotencyKey}:capture`),
    shareCount,
    shareIndex
  );
  if (captured.state === "CAPTURED" && (await isSplitFullySettled(idempotencyKeyPrefix, shareCount))) {
    await markTabPaid(tabId);
  }
  return captured;
}

/**
 * Cash counterpart to splitCheckoutCardShare — settles one share's amount
 * in cash, mirroring cashCheckoutTab's shape (idempotent, requires an open
 * CashDrawerSession, one PaymentTransaction + one CashDrawerEvent in a
 * single serializable transaction, best-effort drawer kick) but scoped to
 * a caller-supplied share amount instead of deriving the tab's full total
 * from its order items, and marking the tab PAID only once every share of
 * the split has settled (via isSplitFullySettled) rather than
 * unconditionally. Records the share's slice of tax and deposit
 * (shareCharges), like the card shares. `retryAttempt` — see
 * splitCheckoutCardShare's doc comment — keeps the key uniform across
 * tender types even though a bare insufficient-tender rejection here
 * never persists a row in the first place (thrown before the `create`).
 */
export async function splitCheckoutCashShare(
  tabId: string,
  amount: number,
  shareCount: number,
  shareIndex: number,
  retryAttempt: number,
  amountTendered: number,
  idempotencyKeyPrefix: string,
  staffName?: string
): Promise<{ transaction: PaymentTransaction; changeDue: number }> {
  const idempotencyKey = `${idempotencyKeyPrefix}:${shareIndex}:${retryAttempt}`;

  return withKeyedMutex(`cash-checkout:${idempotencyKey}`, async () => {
    const existing = await prisma.paymentTransaction.findUnique({ where: { idempotencyKey } });
    if (existing) {
      const raw = existing.gatewayResponseRaw as { changeDue?: number } | null;
      return { transaction: existing, changeDue: raw?.changeDue ?? 0 };
    }

    const tab = await prisma.tab.findUnique({ where: { id: tabId } });
    if (!tab) throw new TabNotFoundError(tabId);
    if (tab.status !== "OPEN") throw new TabNotOpenError(tabId);

    const shareAmount = splitAmountIntoShares(amount, shareCount)[shareIndex];
    const changeDue = Math.round((amountTendered - shareAmount) * 100) / 100;
    if (changeDue < 0) throw new InsufficientCashTenderedError(amountTendered, shareAmount);

    const charges = await shareCharges(tabId, shareCount, shareIndex);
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
            amount: shareAmount,
            ...charges,
            state: "CAPTURED",
            providerTransactionId,
            gatewayResponseRaw: { amountTendered, changeDue } as Prisma.InputJsonValue,
          },
        });
        await tx.auditLedgerEntry.create({
          data: { transactionId: created.id, event: "CASH_CHECKOUT_CAPTURED", detail: { amountTendered, changeDue, splitShare: true } },
        });
        await tx.cashDrawerEvent.create({
          data: {
            sessionId: session.id,
            type: "SALE",
            amount: shareAmount,
            staffName: staffName || null,
            paymentTransactionId: created.id,
          },
        });
        return created;
      }, SERIALIZABLE)
    );

    if (await isSplitFullySettled(idempotencyKeyPrefix, shareCount)) {
      await markTabPaid(tabId);
    }

    const config = await getCashDrawerConfig();
    await kickDrawer(config);

    return { transaction, changeDue };
  });
}
