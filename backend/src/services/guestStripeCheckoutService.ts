// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { TaxLine } from "../lib/taxes.js";
import { Prisma, type PaymentTransaction } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { withSerializableRetry } from "../lib/serializableRetry.js";
import { computeSubtotal, computeDeposit, TAX_CATEGORY_INCLUDE, computeTaxBreakdown, taxLineSnapshots } from "../lib/pricing.js";
import { guestTabInclude, type GuestTab } from "../lib/guestTabInclude.js";
import { getVenueFeatureFlags } from "./venueFeatureFlagsService.js";
import { PaymentStateMachine } from "../payments/PaymentStateMachine.js";
import { isPracticeSale } from "../payments/index.js";
import { StripeRestClient } from "../payments/stripeRest.js";
import { emitTabStatusChanged } from "../sockets/io.js";
import {
  markTabPaid,
  TabNotFoundError,
  TabNotOpenError,
  TransactionNotFoundError,
  InvalidTransactionStateError,
} from "./paymentTransactionService.js";
import { computeTipAmount, NothingToChargeError, type TipSelection } from "./guestCheckoutService.js";

export { TabNotFoundError, TabNotOpenError, TransactionNotFoundError, InvalidTransactionStateError, NothingToChargeError };

const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable };

/** A PaymentIntent create/retrieve call itself failed — distinct from a card being declined, which only ever happens client-side in this flow (see the class doc comment on why). */
export class StripeCheckoutSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StripeCheckoutSetupError";
  }
}

export interface StartGuestStripeCheckoutResult {
  transactionId: string;
  clientSecret: string;
  publishableKey: string;
  subtotal: number;
  tax: number;
  deposit: number;
  tip: number;
}

export interface FinalizeGuestStripeCheckoutResult {
  transaction: PaymentTransaction;
  tab: GuestTab;
  stillProcessing: boolean;
  failed: boolean;
}

/**
 * Idempotently gets-or-creates the PENDING ledger row for this checkout,
 * mirroring paymentTransactionService's getOrCreatePendingTransaction —
 * duplicated rather than reused because this flow's tip is known and
 * fixed upfront (the guest picks it before tapping Pay), so it belongs on
 * the row from creation, unlike every other flow where tip arrives later
 * via a separate adjustment call.
 */
async function getOrCreatePendingCheckoutTransaction(
  tabId: string,
  amount: number,
  tax: number,
  deposit: number,
  tipAmount: number,
  idempotencyKey: string,
  taxLines: TaxLine[]
): Promise<PaymentTransaction> {
  return withSerializableRetry(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.paymentTransaction.findUnique({ where: { idempotencyKey } });
      if (existing) return existing;

      const tab = await tx.tab.findUnique({ where: { id: tabId } });
      if (!tab) throw new TabNotFoundError(tabId);
      if (tab.status !== "OPEN") throw new TabNotOpenError(tabId);

      const created = await tx.paymentTransaction.create({
        data: {
          tabId,
          providerId: "STRIPE_GUEST_CHECKOUT",
          practice: isPracticeSale("STRIPE_GUEST_CHECKOUT"),
          amount,
          taxAmount: tax,
          taxLines: { create: taxLineSnapshots(taxLines) },
          depositAmount: deposit > 0 ? deposit : null,
          tipAmount,
          idempotencyKey,
          state: "PENDING",
        },
      });
      await tx.auditLedgerEntry.create({
        data: { transactionId: created.id, event: "GUEST_STRIPE_CHECKOUT_STARTED", detail: { amount, tipAmount } },
      });
      return created;
    }, SERIALIZABLE)
  );
}

/**
 * Real guest self-checkout via Stripe's Payment Element — deliberately
 * NOT built as a PaymentAdapter (see StripeTerminalAdapter for that
 * shape). A browser card-collection step is fundamentally split across
 * two server calls with client-side work in between, which doesn't fit
 * PaymentAdapter.preAuthorize()'s one-call-resolves-to-a-final-outcome
 * contract at all.
 *
 * Tip is baked into the PaymentIntent amount from creation (the guest
 * already picks it before tapping Pay) — no overcapture trick needed,
 * that was only required for staff's card-present flow where tip is
 * often decided after the physical tap.
 *
 * Creates a PaymentIntent with automatic capture (no manual capture step,
 * unlike Terminal) and `automatic_payment_methods` so Stripe.js decides
 * what to render. The row stays PENDING until finalizeGuestStripeCheckout
 * confirms the client's confirmPayment() actually succeeded — a card
 * decline is surfaced entirely client-side by Stripe.js and never reaches
 * this function at all; setup only fails here on a genuine Stripe API/
 * network problem (StripeCheckoutSetupError).
 */
export async function startGuestStripeCheckout(
  client: StripeRestClient,
  tabId: string,
  tip: TipSelection,
  idempotencyKey: string,
  publishableKey: string
): Promise<StartGuestStripeCheckoutResult> {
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
  const amount = Math.round((subtotal + tax + deposit) * 100) / 100;

  let transaction = await getOrCreatePendingCheckoutTransaction(tabId, amount, tax, deposit, tipAmount, idempotencyKey, taxes.lines);

  if (transaction.providerTransactionId) {
    // A retried /start call for a checkout already in flight — reuse the
    // existing PaymentIntent's client_secret rather than creating a
    // second one (Stripe retrieve, like create, returns client_secret).
    const { status, json } = await client.get(`/payment_intents/${transaction.providerTransactionId}`);
    if (status < 200 || status >= 300) {
      const error = json.error as { message?: string } | undefined;
      throw new StripeCheckoutSetupError(error?.message ?? `Stripe API error (${status})`);
    }
    return {
      transactionId: transaction.id,
      clientSecret: json.client_secret as string,
      publishableKey,
      subtotal,
      tax,
      deposit,
      tip: tipAmount,
    };
  }

  const totalCents = Math.round((amount + tipAmount) * 100);
  const body = client.encodeForm({
    amount: totalCents,
    currency: "usd",
    "automatic_payment_methods[enabled]": true,
  });
  const { status, json } = await client.post("/payment_intents", body, `${idempotencyKey}:create`);
  if (status < 200 || status >= 300) {
    const error = json.error as { message?: string } | undefined;
    throw new StripeCheckoutSetupError(error?.message ?? `Stripe API error (${status})`);
  }

  transaction = await prisma.paymentTransaction.update({
    where: { id: transaction.id },
    data: { providerTransactionId: json.id as string, gatewayResponseRaw: json as Prisma.InputJsonValue },
  });

  return { transactionId: transaction.id, clientSecret: json.client_secret as string, publishableKey, subtotal, tax, deposit, tip: tipAmount };
}

/**
 * Confirms the outcome of a PaymentIntent the guest just confirmed
 * client-side, via a short outbound poll — not a webhook. This project is
 * LAN-first with zero required runtime internet dependency (the public
 * tunnel is explicitly optional), and a webhook needs Stripe to reach
 * INTO this backend, which won't work for a taproom that never enables
 * it. Polling GET /v1/payment_intents/{id} right after the client's
 * confirmPayment() resolves is outbound-only, and mirrors the same
 * pattern StripeTerminalAdapter.pollReaderAction already proved live for
 * reader confirmation.
 *
 * `tabId` is required and checked against the loaded transaction (not
 * just trusted from the URL) — same defense-in-depth posture as
 * resolveTableToken in routes/guest.ts: a transactionId for a different
 * tab should 404, not silently finalize the wrong tab.
 */
export async function finalizeGuestStripeCheckout(
  client: StripeRestClient,
  tabId: string,
  transactionId: string,
  pollAttempts = 4,
  pollIntervalMs = 750
): Promise<FinalizeGuestStripeCheckoutResult> {
  let transaction = await prisma.paymentTransaction.findUnique({ where: { id: transactionId } });
  if (!transaction || transaction.tabId !== tabId) throw new TransactionNotFoundError(transactionId);

  if (transaction.state === "CAPTURED" || transaction.state === "FAILED") {
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: transaction.tabId }, include: guestTabInclude });
    return { transaction, tab, stillProcessing: false, failed: transaction.state === "FAILED" };
  }

  if (transaction.state !== "PENDING" || !transaction.providerTransactionId) {
    throw new InvalidTransactionStateError(`Transaction ${transactionId} has no PaymentIntent to finalize.`);
  }

  let json: Record<string, unknown> = {};
  let intentStatus = "";
  for (let attempt = 0; attempt < pollAttempts; attempt++) {
    const res = await client.get(`/payment_intents/${transaction.providerTransactionId}`);
    if (res.status < 200 || res.status >= 300) {
      const error = res.json.error as { message?: string } | undefined;
      throw new StripeCheckoutSetupError(error?.message ?? `Stripe API error (${res.status})`);
    }
    json = res.json;
    intentStatus = json.status as string;
    if (intentStatus === "succeeded" || intentStatus === "canceled" || intentStatus === "requires_payment_method") break;
    if (attempt < pollAttempts - 1) await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  if (intentStatus === "succeeded") {
    const sm = new PaymentStateMachine(transaction.state);
    sm.send({ type: "AUTHORIZE_SUCCEEDED" });
    sm.send({ type: "CAPTURE_SUCCEEDED" });

    const capturedJson = json;
    transaction = await withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const updated = await tx.paymentTransaction.update({
          where: { id: transactionId },
          data: { state: sm.getState(), gatewayResponseRaw: capturedJson as Prisma.InputJsonValue },
        });
        await tx.auditLedgerEntry.create({
          data: { transactionId: updated.id, event: "GUEST_STRIPE_CHECKOUT_CAPTURED", detail: capturedJson as Prisma.InputJsonValue },
        });
        return updated;
      }, SERIALIZABLE)
    );
    await markTabPaid(transaction.tabId);
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: transaction.tabId }, include: guestTabInclude });
    emitTabStatusChanged({ tabId: tab.id, tableNumber: tab.tableNumber, status: tab.status });
    return { transaction, tab, stillProcessing: false, failed: false };
  }

  if (intentStatus === "canceled" || intentStatus === "requires_payment_method") {
    const lastError = json.last_payment_error as { message?: string } | undefined;
    const sm = new PaymentStateMachine(transaction.state);
    sm.send({ type: "AUTHORIZE_FAILED" });

    const failedJson = json;
    const declineReason = lastError?.message ?? "Payment failed.";
    transaction = await withSerializableRetry(() =>
      prisma.$transaction(async (tx) => {
        const updated = await tx.paymentTransaction.update({
          where: { id: transactionId },
          data: { state: sm.getState(), declineReason, gatewayResponseRaw: failedJson as Prisma.InputJsonValue },
        });
        await tx.auditLedgerEntry.create({
          data: { transactionId: updated.id, event: "GUEST_STRIPE_CHECKOUT_FAILED", detail: failedJson as Prisma.InputJsonValue },
        });
        return updated;
      }, SERIALIZABLE)
    );
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: transaction.tabId }, include: guestTabInclude });
    return { transaction, tab, stillProcessing: false, failed: true };
  }

  // Still genuinely in flight after every retry (e.g. "processing", or a
  // "requires_action" payment method mid-3DS) — not a failure, just not
  // resolved yet. The row stays PENDING; the caller asks the frontend to
  // poll finalize again shortly rather than guessing at an outcome.
  const tab = await prisma.tab.findUniqueOrThrow({ where: { id: transaction.tabId }, include: guestTabInclude });
  return { transaction, tab, stillProcessing: true, failed: false };
}
