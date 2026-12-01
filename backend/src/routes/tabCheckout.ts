// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { Router } from "express";
import { Prisma } from "@prisma/client";
import { TabStatus } from "../lib/prismaEnums.js";
import { prisma } from "../lib/prisma.js";
import { emitTabStatusChanged } from "../sockets/io.js";
import {
  preAuthorizeTab,
  checkoutTab,
  TabNotFoundError,
  TabNotOpenError as PaymentTabNotOpenError,
  PreAuthDeclinedError,
  NoPreAuthOnFileError,
  CaptureFailedError,
} from "../services/paymentService.js";
import {
  cashCheckoutTab,
  NothingToChargeError,
  InsufficientCashTenderedError,
  NoOpenCashDrawerSessionError,
} from "../services/paymentTransactionService.js";
import { getStaffPaymentAdapter, getActiveProviderId } from "../payments/index.js";
import { requireIdempotencyKey } from "./idempotency.js";
import { getPrinterService } from "../printing/index.js";
import type { ReceiptData } from "../printing/escpos.js";
import { computeSubtotal, computeDeposit, computeTaxBreakdown } from "../lib/pricing.js";
import { getVenueSettings } from "../services/venueSettingsService.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";
import { tabInclude, getBottleDepositRate } from "./tabShared.js";

// Settling a tab with a single payment: card preauth and capture, cash,
// the dual-receipt written-tip flow, and signature capture. Mounted under
// /api/tabs by tabs.ts.
export const tabCheckoutRouter = Router();
tabCheckoutRouter.post("/:id/preauth", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;

  const { amount, saveCardForLaterUse } = req.body as { amount?: unknown; saveCardForLaterUse?: unknown };
  // 0 is a legitimate amount here — see VenueFeatureFlags.tabOpenPolicy's
  // CARD_FOR_ID mode, which preauths for $0 purely to obtain cardLastFour
  // as an identifying reference, with no real hold placed.
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return res.status(400).json({ error: "amount must be a non-negative number" });
  }
  try {
    const adapter = await getStaffPaymentAdapter();
    const transaction = await preAuthorizeTab(
      adapter,
      getActiveProviderId(),
      req.params.id,
      amount,
      idempotencyKey,
      saveCardForLaterUse === true
    );
    res.status(200).json(transaction);
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PaymentTabNotOpenError) return res.status(409).json({ error: err.message });
    if (err instanceof PreAuthDeclinedError) {
      return res.status(402).json({ error: err.message, declineReason: err.declineReason });
    }
    throw err;
  }
});

tabCheckoutRouter.post("/:id/checkout", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;

  const tip = typeof (req.body as { tip?: unknown })?.tip === "number" ? (req.body.tip as number) : 0;
  if (tip < 0) return res.status(400).json({ error: "tip must not be negative" });

  try {
    // Computed BEFORE capturing — checkoutTab captures exactly this
    // orderTotal (+tip), not whatever the pre-authorized hold happened to
    // be for (see checkoutTab's doc comment on why those can now differ).
    const preCheckoutTab = await prisma.tab.findUniqueOrThrow({ where: { id: req.params.id }, include: tabInclude });
    const preCheckoutSubtotal = computeSubtotal(preCheckoutTab.orderItems);
    const preCheckoutTaxes = computeTaxBreakdown(preCheckoutTab.orderItems);
    const preCheckoutTax = preCheckoutTaxes.total;
    const preCheckoutDeposit = computeDeposit(preCheckoutTab.orderItems, await getBottleDepositRate());
    const orderTotal = preCheckoutSubtotal + preCheckoutTax + preCheckoutDeposit;

    const adapter = await getStaffPaymentAdapter();
    const { transaction, tab } = await checkoutTab(
      adapter,
      req.params.id,
      orderTotal,
      preCheckoutTax,
      tip,
      idempotencyKey,
      preCheckoutDeposit,
      preCheckoutTaxes.lines
    );

    const fullTab = await prisma.tab.findUniqueOrThrow({
      where: { id: tab.id },
      include: tabInclude,
    });
    const subtotal = computeSubtotal(fullTab.orderItems);
    const receiptTaxes = computeTaxBreakdown(fullTab.orderItems);
    const tax = receiptTaxes.total;
    const deposit = computeDeposit(fullTab.orderItems, await getBottleDepositRate());
    const total = Math.round((subtotal + tax + deposit + tip) * 100) / 100;

    const receipt: ReceiptData = {
      breweryName: getVenueSettings().breweryName,
      address: getVenueSettings().breweryAddress,
      orderNumber: fullTab.id.slice(0, 8).toUpperCase(),
      lineItems: fullTab.orderItems.map((oi) => ({
        name: `${oi.variant.item.name} - ${oi.variant.name}`,
        price: Number(oi.price),
      })),
      subtotal,
      tax,
      taxLines: receiptTaxes.lines,
      deposit,
      tip,
      total,
      cardLastFour: fullTab.cardLastFour ?? undefined,
    };

    // Payment capture already succeeded at this point; printing is
    // best-effort and never blocks checkout — a failed print falls back
    // to the Postgres print queue instead of failing the transaction.
    const printResult = await getPrinterService().printReceipt(fullTab.id, receipt);

    res.status(200).json({ tab: fullTab, chargeId: transaction.providerTransactionId, tip, print: printResult });
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PaymentTabNotOpenError) return res.status(409).json({ error: err.message });
    if (err instanceof NoPreAuthOnFileError) return res.status(409).json({ error: err.message });
    if (err instanceof CaptureFailedError) {
      return res.status(402).json({ error: err.message, failureReason: err.failureReason });
    }
    throw err;
  }
});

/**
 * Cash checkout — the tender-selection counterpart to /preauth+/checkout
 * above, but a single call: cash has no processor to pre-authorize
 * against, it's tendered and settled in one motion at the register. Not
 * available on split-checkout in this pass (splitting physical cash n
 * ways is its own UX problem — out of scope here). Prints a receipt the
 * same best-effort way /checkout does; a cash receipt just omits the
 * card/signature block (see escpos.ts) since cardLastFour is never set.
 */
tabCheckoutRouter.post("/:id/cash-checkout", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;

  const { amountTendered, tip, staffName } = req.body as { amountTendered?: unknown; tip?: unknown; staffName?: unknown };
  if (typeof amountTendered !== "number" || !Number.isFinite(amountTendered) || amountTendered < 0) {
    return res.status(400).json({ error: "amountTendered must be a non-negative number" });
  }
  const tipAmount = typeof tip === "number" && Number.isFinite(tip) && tip >= 0 ? tip : 0;

  try {
    const { transaction, changeDue } = await cashCheckoutTab(
      req.params.id,
      amountTendered,
      tipAmount,
      idempotencyKey,
      typeof staffName === "string" ? staffName : undefined
    );

    const fullTab = await prisma.tab.findUniqueOrThrow({ where: { id: transaction.tabId }, include: tabInclude });
    const subtotal = computeSubtotal(fullTab.orderItems);
    const receiptTaxes = computeTaxBreakdown(fullTab.orderItems);
    const tax = receiptTaxes.total;
    const deposit = computeDeposit(fullTab.orderItems, await getBottleDepositRate());
    const total = Math.round((subtotal + tax + deposit + tipAmount) * 100) / 100;

    const receipt: ReceiptData = {
      breweryName: getVenueSettings().breweryName,
      address: getVenueSettings().breweryAddress,
      orderNumber: fullTab.id.slice(0, 8).toUpperCase(),
      lineItems: fullTab.orderItems.map((oi) => ({
        name: `${oi.variant.item.name} - ${oi.variant.name}`,
        price: Number(oi.price),
      })),
      subtotal,
      tax,
      taxLines: receiptTaxes.lines,
      deposit,
      tip: tipAmount,
      total,
    };
    const printResult = await getPrinterService().printReceipt(fullTab.id, receipt);

    res.status(200).json({ tab: fullTab, transaction, changeDue, print: printResult });
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PaymentTabNotOpenError) return res.status(409).json({ error: err.message });
    if (err instanceof NothingToChargeError) return res.status(409).json({ error: err.message });
    if (err instanceof InsufficientCashTenderedError) return res.status(400).json({ error: err.message });
    if (err instanceof NoOpenCashDrawerSessionError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

/**
 * Starts the dual-receipt (non-touch card checkout) flow: staff has
 * already preauthed for the tab's current total via /preauth (same as
 * the touch kiosk does) — this prints two receipts with a blank tip/
 * total write-in line and a signature line (merchant copy + customer
 * copy) and parks the tab as AWAITING_TIP. No capture happens here; the
 * written-in tip gets settled later, in one batch, when the cash-drawer
 * session closes (see cashDrawerSessionService.closeSession's gate and
 * POST /:id/settle-written-tip below). Idempotent against a retry: if
 * the tab is already past OPEN, this is a no-op that just returns its
 * current state rather than reprinting.
 */
tabCheckoutRouter.post<{ id: string }>("/:id/dual-receipt-checkout", async (req, res) => {
  const tab = await prisma.tab.findUnique({ where: { id: req.params.id }, include: tabInclude });
  if (!tab) return res.status(404).json({ error: "Tab not found" });

  if (tab.status !== TabStatus.OPEN) {
    // Already started (or settled/voided) — nothing to (re)print.
    return res.status(200).json({ tab });
  }

  const pending = await prisma.paymentTransaction.findFirst({
    where: { tabId: tab.id, state: "AUTHORIZED" },
    orderBy: { createdAt: "desc" },
  });
  if (!pending) return res.status(409).json({ error: `Tab ${tab.id} has no pre-authorized payment to print a receipt for.` });

  const subtotal = computeSubtotal(tab.orderItems);
  const receiptTaxes = computeTaxBreakdown(tab.orderItems);
  const tax = receiptTaxes.total;
  const { tipTierLowPercent, tipTierMediumPercent, tipTierHighPercent, bottleDepositEnabled, bottleDepositAmount } =
    await getVenueFeatureFlags();
  const deposit = computeDeposit(tab.orderItems, bottleDepositEnabled ? Number(bottleDepositAmount) : 0);
  const chargeableTotal = subtotal + tax + deposit;
  // Suggested against the pre-tax subtotal, not chargeableTotal
  // (subtotal+tax) — the industry-standard convention (Toast/Square/
  // Clover), avoiding "tipping on tax." Matches CheckoutKiosk.tsx's
  // identical calculation for the same tiers, kept consistent between
  // the two checkout flows.
  const suggestedTips = [
    { label: "Low", percent: tipTierLowPercent },
    { label: "Medium", percent: tipTierMediumPercent },
    { label: "High", percent: tipTierHighPercent },
  ].map(({ label, percent }) => ({ label, percent, amount: Math.round(subtotal * (percent / 100) * 100) / 100 }));

  const receiptBase: Omit<ReceiptData, "copyLabel"> = {
    breweryName: getVenueSettings().breweryName,
    address: getVenueSettings().breweryAddress,
    orderNumber: tab.id.slice(0, 8).toUpperCase(),
    lineItems: tab.orderItems.map((oi) => ({
      name: `${oi.variant.item.name} - ${oi.variant.name}`,
      price: Number(oi.price),
    })),
    subtotal,
    tax,
    taxLines: receiptTaxes.lines,
    deposit,
    tip: 0,
    total: chargeableTotal,
    cardLastFour: tab.cardLastFour ?? undefined,
    tipMode: "blank",
    suggestedTips,
  };

  const printer = getPrinterService();
  const merchantPrint = await printer.printReceipt(tab.id, { ...receiptBase, copyLabel: "MERCHANT COPY" });
  const customerPrint = await printer.printReceipt(tab.id, { ...receiptBase, copyLabel: "CUSTOMER COPY" });

  const updatedTab = await prisma.tab.update({ where: { id: tab.id }, data: { status: TabStatus.AWAITING_TIP } });
  emitTabStatusChanged({ tabId: updatedTab.id, tableNumber: updatedTab.tableNumber, status: updatedTab.status });

  const fullTab = await prisma.tab.findUniqueOrThrow({ where: { id: tab.id }, include: tabInclude });
  res.status(200).json({ tab: fullTab, print: [merchantPrint, customerPrint] });
});

/**
 * Batch-settles one AWAITING_TIP tab's written-in tip, called from the
 * cash-drawer session close flow (CashDrawerPanel.tsx) — never a
 * standalone entry point, per the "strictly batched at shift close"
 * design (see cashDrawerSessionService.closeSession's gate, which
 * blocks close while any tab is still AWAITING_TIP). Delegates straight
 * to the existing checkoutTab — it has no tab.status guard, so this
 * works unmodified against a tab that isn't OPEN. Deliberately prints
 * no receipt: the customer already left with their copy.
 */
tabCheckoutRouter.post<{ id: string }>("/:id/settle-written-tip", async (req, res) => {
  const idempotencyKey = requireIdempotencyKey(req, res);
  if (!idempotencyKey) return;

  const { tipAmount } = req.body as { tipAmount?: unknown };
  if (typeof tipAmount !== "number" || !Number.isFinite(tipAmount) || tipAmount < 0) {
    return res.status(400).json({ error: "tipAmount must be a non-negative number" });
  }

  try {
    const preCheckoutTab = await prisma.tab.findUniqueOrThrow({ where: { id: req.params.id }, include: tabInclude });
    const subtotal = computeSubtotal(preCheckoutTab.orderItems);
    const taxes = computeTaxBreakdown(preCheckoutTab.orderItems);
    const tax = taxes.total;
    const deposit = computeDeposit(preCheckoutTab.orderItems, await getBottleDepositRate());
    const orderTotal = subtotal + tax + deposit;

    const adapter = await getStaffPaymentAdapter();
    const { tab } = await checkoutTab(adapter, req.params.id, orderTotal, tax, tipAmount, idempotencyKey, deposit, taxes.lines);

    const fullTab = await prisma.tab.findUniqueOrThrow({ where: { id: tab.id }, include: tabInclude });
    res.status(200).json({ tab: fullTab });
  } catch (err) {
    if (err instanceof TabNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof NoPreAuthOnFileError) return res.status(409).json({ error: err.message });
    if (err instanceof CaptureFailedError) {
      return res.status(402).json({ error: err.message, failureReason: err.failureReason });
    }
    throw err;
  }
});

/**
 * Stores a customer's on-screen signature from the checkout kiosk flow
 * (CheckoutKiosk.tsx). Routine part of checkout, same gate as
 * order-items/preauth — capturing it already required the customer's
 * own confirm tap, nothing extra to check here.
 */
tabCheckoutRouter.post<{ id: string }>("/:id/signature", async (req, res) => {
  const { imageData } = req.body as { imageData?: unknown };
  if (typeof imageData !== "string" || !imageData) {
    return res.status(400).json({ error: "imageData (base64) is required" });
  }
  try {
    const signature = await prisma.signature.create({
      data: { tabId: req.params.id, imageData: Buffer.from(imageData, "base64") },
    });
    res.status(201).json({ id: signature.id, createdAt: signature.createdAt });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      return res.status(404).json({ error: "Tab not found" });
    }
    throw err;
  }
});

/**
 * Rare dispute-lookup path — viewing isn't the sensitive part (the
 * customer already consented by signing), so this stays at the same
 * staffNetworkOnly-only gate as the rest of this router.
 */
tabCheckoutRouter.get<{ id: string }>("/:id/signatures", async (req, res) => {
  const signatures = await prisma.signature.findMany({
    where: { tabId: req.params.id },
    orderBy: { createdAt: "desc" },
  });
  res.json(
    signatures.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      imageData: Buffer.from(s.imageData).toString("base64"),
    }))
  );
});
