// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { getVenueSettings } from "../services/venueSettingsService.js";
import { Router } from "express";
import { rateLimit, MemoryStore } from "express-rate-limit";
import { TabStatus } from "../lib/prismaEnums.js";
import { prisma } from "../lib/prisma.js";
import {
  submitGuestOrderRequests,
  TabNotFoundError,
  TabNotOpenForGuestOrdersError,
  GuestVariantNotFoundError,
} from "../services/guestOrderService.js";
import {
  guestCheckoutTab,
  NothingToChargeError,
  TabNotFoundError as CheckoutTabNotFoundError,
  TabNotOpenError as CheckoutTabNotOpenError,
  PreAuthDeclinedError,
  CaptureFailedError,
  type TipSelection,
} from "../services/guestCheckoutService.js";
import {
  startGuestStripeCheckout,
  finalizeGuestStripeCheckout,
  StripeCheckoutSetupError,
  TransactionNotFoundError,
  InvalidTransactionStateError,
} from "../services/guestStripeCheckoutService.js";
import { getGuestWalletAdapter, getGuestPaymentMode, getGuestStripeConfig, defaultHttpClient } from "../payments/index.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";
import { StripeRestClient } from "../payments/stripeRest.js";
import { guestTabInclude } from "../lib/guestTabInclude.js";
import { requireIdempotencyKey } from "./idempotency.js";
import { attachEffectivePricing } from "../services/pricingRuleService.js";
import { filterDisabledPourSizes } from "../services/pourSizeService.js";
import { emitTabCreated } from "../sockets/io.js";

export const guestRouter = Router();

// Every /tabs/:id route here is only for guest tabs, i.e. ones opened at
// a table (always by QR). A staff-opened bar tab, possibly with a card on
// file, answers 404 exactly like a nonexistent one, so a leaked or guessed
// id can't be used to read someone's tab or pay against it from a phone.
guestRouter.param("id", async (req, res, next, id: string) => {
  const tab = await prisma.tab.findUnique({ where: { id }, select: { tableNumber: true } });
  if (!tab || tab.tableNumber === null) {
    res.status(404).json({ error: "Tab not found" });
    return;
  }
  next();
});

// internalNotes is staff-only (tasting notes, allergens, stock counts,
// pricing rationale) — every place a Tap/Item reaches a guest, at any
// nesting depth, omits it server-side. Not just a frontend rendering
// choice: the raw response is otherwise readable via devtools even
// though no guest UI ever displays it.
const guestItemOmit = { internalNotes: true } as const;
const guestTapOmit = { internalNotes: true } as const;

const tabInclude = guestTabInclude;

/** Live tap list + full menu for the mobile QR ordering view. */
guestRouter.get("/menu", async (_req, res) => {
  const [taps, items] = await Promise.all([
    prisma.tap.findMany({ where: { active: true }, omit: guestTapOmit, orderBy: { tapNumber: "asc" } }),
    prisma.item.findMany({
      where: { active: true },
      omit: guestItemOmit,
      include: { variants: { include: { associatedTap: { omit: guestTapOmit } } } },
      orderBy: { name: "asc" },
    }),
  ]);

  // Same pricing-rule resolution the staff catalog gets (items.ts,
  // taps.ts) — a guest sees the exact same live discounted price/badge a
  // staff member does, computed here rather than trusted from anywhere
  // else. `items` above already includes every active item's variants
  // with associatedTapId, so attachEffectivePricing's own discountedTapIds
  // output already covers every tap — no separate getDiscountedTapIds
  // query needed here the way taps.ts (which has no variants loaded)
  // requires one.
  const { items: pricedItems, discountedTapIds } = await attachEffectivePricing(items);
  const discountedTapIdSet = new Set(discountedTapIds);
  const flags = await getVenueFeatureFlags();
  const visibleItems = filterDisabledPourSizes(pricedItems, flags);

  res.json({
    taps: taps.map((tap) => ({ ...tap, discounted: discountedTapIdSet.has(tap.id) })),
    items: visibleItems,
    breweryName: getVenueSettings().breweryName,
  });
});

/**
 * Resolves the opaque QR token from the URL to a real table number — see
 * the comment on the Table model for why the guest API is keyed by this
 * unguessable token rather than the (small, sequential, trivially
 * enumerable) table number itself. 404s rather than distinguishing
 * "malformed" from "unknown" for the same reason InvalidCredentialsError
 * doesn't distinguish bad username from bad password: no reason to help
 * someone probing this narrow down what a valid token looks like.
 */
async function resolveTableToken(
  qrToken: string,
  res: import("express").Response
): Promise<number | null> {
  const table = await prisma.table.findUnique({ where: { qrToken } });
  if (!table) {
    res.status(404).json({ error: "Unknown table QR code." });
    return null;
  }
  return table.tableNumber;
}

/**
 * Start-a-tab is rate-limited (unlike every other guest route) because
 * it's the one write reachable purely from knowing/guessing a QR token —
 * once this API is reachable beyond the taproom's own LAN (e.g. through a
 * tunnel for remote menu browsing), it's the natural target for scripted
 * abuse in a way "add items to a tab you already own" isn't. Generous
 * enough that a real table's NAT-shared Wi-Fi burst never trips it.
 */
// An explicit store (rather than the default one rateLimit() would
// create internally) so integration tests can reset it between cases —
// otherwise every test in a file that starts several tabs would
// accumulate against the same real 10-minute window and eventually trip
// the very limit being incidentally exercised, not tested.
export const startTabRateLimitStore = new MemoryStore();
const startTabRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  store: startTabRateLimitStore,
  message: { error: "Too many attempts to start a tab. Please wait a few minutes and try again." },
});

/** The guest's currently open tab at this table, or null if the table is free. */
guestRouter.get("/tables/:qrToken/tab", async (req, res) => {
  const tableNumber = await resolveTableToken(req.params.qrToken, res);
  if (tableNumber === null) return;

  const tab = await prisma.tab.findFirst({
    where: { tableNumber, status: TabStatus.OPEN },
    include: tabInclude,
  });
  res.json({ tab: tab ?? null, tableNumber });
});

/** Guest starts a new tab linked to their table. */
guestRouter.post<{ qrToken: string }>("/tables/:qrToken/tab", startTabRateLimit, async (req, res) => {
  const { atTableOrderingEnabled } = await getVenueFeatureFlags();
  if (!atTableOrderingEnabled) {
    return res.status(403).json({ error: "At-table ordering is currently unavailable. Please order at the bar." });
  }

  const tableNumber = await resolveTableToken(req.params.qrToken, res);
  if (tableNumber === null) return;

  const { tabName } = (req.body ?? {}) as { tabName?: unknown };
  if (typeof tabName !== "string" || tabName.trim().length === 0) {
    return res.status(400).json({ error: "tabName is required" });
  }

  const existing = await prisma.tab.findFirst({ where: { tableNumber, status: TabStatus.OPEN } });
  if (existing) {
    return res.status(409).json({ error: `Table ${tableNumber} already has an open tab.`, tab: existing, tableNumber });
  }

  const tab = await prisma.tab.create({
    data: { tabName: tabName.trim(), tableNumber, status: TabStatus.OPEN },
    include: tabInclude,
  });
  emitTabCreated({ tab, tableNumber });
  res.status(201).json({ tab, tableNumber });
});

/** Guest's own tab detail (balance + order status), for initial load / reconnect. */
guestRouter.get("/tabs/:id", async (req, res) => {
  const tab = await prisma.tab.findUnique({ where: { id: req.params.id }, include: tabInclude });
  if (!tab) return res.status(404).json({ error: "Tab not found" });
  res.json({ tab });
});

/** Guest submits drinks from the menu; each becomes a PENDING request on the bartender rail. */
guestRouter.post("/tabs/:id/order-requests", async (req, res) => {
  const { atTableOrderingEnabled } = await getVenueFeatureFlags();
  if (!atTableOrderingEnabled) {
    return res.status(403).json({ error: "At-table ordering is currently unavailable. Please order at the bar." });
  }

  const { variantIds, clientRequestId } = (req.body ?? {}) as { variantIds?: unknown; clientRequestId?: unknown };
  if (!Array.isArray(variantIds) || variantIds.length === 0 || !variantIds.every((v) => typeof v === "string")) {
    return res.status(400).json({ error: "variantIds must be a non-empty array of strings" });
  }
  try {
    const requests = await submitGuestOrderRequests(
      req.params.id,
      variantIds,
      typeof clientRequestId === "string" ? clientRequestId : undefined
    );
    res.status(201).json(requests);
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof TabNotOpenForGuestOrdersError) return res.status(409).json({ error: err.message });
    if (err instanceof GuestVariantNotFoundError) return res.status(404).json({ error: err.message });
    throw err;
  }
});

function parseTip(body: unknown, res: import("express").Response): TipSelection | null {
  const { tipPercent, tipAmount } = (body ?? {}) as { tipPercent?: unknown; tipAmount?: unknown };

  if (tipPercent !== undefined) {
    if (tipPercent === 18 || tipPercent === 20 || tipPercent === 25) {
      return { type: "percent", percent: tipPercent };
    }
    res.status(400).json({ error: "tipPercent must be 18, 20, or 25" });
    return null;
  }
  if (typeof tipAmount === "number") {
    return { type: "custom", amount: tipAmount };
  }
  res.status(400).json({ error: "Provide tipPercent (18|20|25) or a custom tipAmount" });
  return null;
}

/**
 * Guest-initiated checkout, step 1 of 2. In mock mode (the default —
 * GUEST_PAYMENT_PROVIDER unset), this resolves the whole checkout
 * immediately via the digital-wallet stub, same as the old single-shot
 * route, and the response carries `mock: true` so the frontend renders
 * its existing simple Pay button. When GUEST_PAYMENT_PROVIDER=STRIPE,
 * this only creates the PaymentIntent and returns a `clientSecret` for
 * the frontend to mount Stripe's Payment Element against — the actual
 * card collection happens client-side, confirmed via /checkout/finalize.
 */
guestRouter.post("/tabs/:id/checkout/start", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;

  const tip = parseTip(req.body, res);
  if (tip === null) return;

  try {
    if (getGuestPaymentMode() === "STRIPE") {
      const { secretKey, publishableKey } = getGuestStripeConfig();
      const client = new StripeRestClient(defaultHttpClient, secretKey);
      const result = await startGuestStripeCheckout(client, req.params.id, tip, idempotencyKey, publishableKey);
      return res.status(200).json({ mock: false, ...result });
    }

    const adapter = await getGuestWalletAdapter();
    const { transaction, tab, subtotal, tax, tip: tipAmount } = await guestCheckoutTab(
      adapter,
      req.params.id,
      tip,
      idempotencyKey
    );
    res.status(200).json({ mock: true, tab, chargeId: transaction.providerTransactionId, subtotal, tax, tip: tipAmount });
  } catch (err) {
    if (err instanceof CheckoutTabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof CheckoutTabNotOpenError) return res.status(409).json({ error: err.message });
    if (err instanceof NothingToChargeError) return res.status(409).json({ error: err.message });
    if (err instanceof RangeError) return res.status(400).json({ error: err.message });
    if (err instanceof PreAuthDeclinedError) {
      return res.status(402).json({ error: err.message, declineReason: err.declineReason });
    }
    if (err instanceof CaptureFailedError) {
      return res.status(402).json({ error: err.message, failureReason: err.failureReason });
    }
    if (err instanceof StripeCheckoutSetupError) return res.status(502).json({ error: err.message });
    throw err;
  }
});

/**
 * Guest-initiated checkout, step 2 of 2 — Stripe mode only. Called after
 * the frontend's stripe.confirmPayment() resolves in-page (or after
 * redirecting back from a payment method that required it). Polls
 * Stripe briefly for the PaymentIntent's final state; a 202 response
 * means the frontend should call this again shortly (still processing,
 * e.g. mid-3DS), not that anything failed.
 */
guestRouter.post("/tabs/:id/checkout/finalize", async (req, res) => {
  const { transactionId } = (req.body ?? {}) as { transactionId?: unknown };
  if (typeof transactionId !== "string" || !transactionId) {
    return res.status(400).json({ error: "transactionId is required" });
  }

  try {
    const { secretKey } = getGuestStripeConfig();
    const client = new StripeRestClient(defaultHttpClient, secretKey);
    const result = await finalizeGuestStripeCheckout(client, req.params.id, transactionId);

    if (result.stillProcessing) {
      return res.status(202).json({ stillProcessing: true });
    }
    if (result.failed) {
      return res.status(402).json({ error: result.transaction.declineReason ?? "Payment failed.", declineReason: result.transaction.declineReason });
    }
    res.status(200).json({ tab: result.tab, chargeId: result.transaction.providerTransactionId });
  } catch (err) {
    if (err instanceof TransactionNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof InvalidTransactionStateError) return res.status(409).json({ error: err.message });
    if (err instanceof StripeCheckoutSetupError) return res.status(502).json({ error: err.message });
    throw err;
  }
});
