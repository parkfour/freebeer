// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { Router } from "express";
import { TabStatus } from "../lib/prismaEnums.js";
import { prisma } from "../lib/prisma.js";
import {
  addOrderItemsToTab,
  voidTab,
  InsufficientVolumeError,
  TabNotOpenError,
  TabNotFoundError as VoidTabNotFoundError,
  VariantNotFoundError,
  PourSizeDisabledError,
} from "../services/orderService.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";
import { tabInclude } from "./tabShared.js";
import { tabCheckoutRouter } from "./tabCheckout.js";
import { tabSplitCheckoutRouter } from "./tabSplitCheckout.js";
import { tabRefundsRouter } from "./tabRefunds.js";

export const tabsRouter = Router();

tabsRouter.get("/", async (req, res) => {
  const status = req.query.status as string | undefined;
  const tabs = await prisma.tab.findMany({
    where: status ? { status: status as TabStatus } : undefined,
    include: tabInclude,
    orderBy: { openedAt: "desc" },
  });
  res.json(tabs);
});

tabsRouter.get("/:id", async (req, res) => {
  const tab = await prisma.tab.findUnique({ where: { id: req.params.id }, include: tabInclude });
  if (!tab) return res.status(404).json({ error: "Tab not found" });
  res.json(tab);
});

tabsRouter.post("/", async (req, res) => {
  const { tabName, cardToken, tableNumber, seatNumber } = req.body as {
    tabName?: unknown;
    cardToken?: unknown;
    tableNumber?: unknown;
    seatNumber?: unknown;
  };
  if (typeof tabName !== "string" || !tabName) return res.status(400).json({ error: "tabName is required" });
  if (tableNumber !== undefined && (!Number.isInteger(tableNumber) || (tableNumber as number) <= 0)) {
    return res.status(400).json({ error: "tableNumber, if provided, must be a positive integer" });
  }
  if (seatNumber !== undefined && (!Number.isInteger(seatNumber) || (seatNumber as number) <= 0)) {
    return res.status(400).json({ error: "seatNumber, if provided, must be a positive integer" });
  }

  // A nameless walk-up tab (no tableNumber) always works, even with
  // table service switched off — that's the "just bartender stations"
  // flow the toggle exists to preserve. Only linking a tab to a table is
  // gated. seatNumber is never gated by tableServiceEnabled — bar seats
  // are the same "just bartender stations" flow, just via the floor map
  // instead of a bare walk-up tab.
  if (typeof tableNumber === "number") {
    const { tableServiceEnabled } = await getVenueFeatureFlags();
    if (!tableServiceEnabled) {
      return res.status(403).json({ error: "Table service is currently disabled." });
    }
  }

  // Same guard guest.ts's POST /tables/:qrToken/tab already applies —
  // a table-service handheld and a guest scanning that table's own QR
  // code must never both be able to open a second, conflicting tab for
  // the same physical table. Seats get the identical guard: two staff
  // devices tapping the same empty bar seat at once must not both win.
  if (typeof tableNumber === "number") {
    const existing = await prisma.tab.findFirst({ where: { tableNumber, status: TabStatus.OPEN } });
    if (existing) {
      return res.status(409).json({ error: `Table ${tableNumber} already has an open tab.`, tab: existing });
    }
  }
  if (typeof seatNumber === "number") {
    const existing = await prisma.tab.findFirst({ where: { seatNumber, status: TabStatus.OPEN } });
    if (existing) {
      return res.status(409).json({ error: `Seat ${seatNumber} already has an open tab.`, tab: existing });
    }
  }

  const tab = await prisma.tab.create({
    data: {
      tabName,
      cardToken: typeof cardToken === "string" ? cardToken : null,
      tableNumber: typeof tableNumber === "number" ? tableNumber : null,
      seatNumber: typeof seatNumber === "number" ? seatNumber : null,
      status: TabStatus.OPEN,
    },
    // Same shape GET / and GET /:id already return. A brand-new tab has
    // no orderItems/paymentTransactions yet, but the frontend's Tab type
    // requires the array (not undefined) — found live 2026-09-02 via the
    // table-service handheld: TableGrid opens a tab and immediately
    // renders its bill, and a bare create() with no include crashed that
    // render the same way an un-included guest tab fetch did in an
    // earlier incident (see guestTabInclude.ts's doc comment). This route
    // had no real caller before the handheld, so the gap was latent.
    include: tabInclude,
  });
  res.status(201).json(tab);
});

tabsRouter.post("/:id/order-items", async (req, res) => {
  const { variantIds } = req.body as { variantIds?: unknown };
  if (!Array.isArray(variantIds) || variantIds.length === 0 || !variantIds.every((v) => typeof v === "string")) {
    return res.status(400).json({ error: "variantIds must be a non-empty array of strings" });
  }
  try {
    const orderItems = await addOrderItemsToTab(req.params.id, variantIds);
    res.status(201).json(orderItems);
  } catch (err) {
    if (err instanceof TabNotOpenError) return res.status(409).json({ error: err.message });
    if (err instanceof InsufficientVolumeError) return res.status(409).json({ error: err.message });
    if (err instanceof VariantNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PourSizeDisabledError) return res.status(403).json({ error: err.message });
    throw err;
  }
});

/**
 * Voids a tab: a privileged correction for a mistake, not a routine
 * checkout path — closes it without payment, per `restoreVolume`
 * either restoring the tap volume its order items deducted (the items
 * were never actually poured) or leaving it deducted (they were,
 * the void only forgives the charge). See orderService.voidTab.
 */
tabsRouter.patch<{ id: string }>(
  "/:id/close",
  requirePrivilege(PRIVILEGE_KEYS.VOID_TAB, { action: "void_tab", targetType: "Tab", targetIdParam: "id" }),
  async (req, res) => {
    const restoreVolume = (req.body as { restoreVolume?: unknown })?.restoreVolume === true;
    try {
      const tab = await voidTab(req.params.id, restoreVolume);
      res.json(tab);
    } catch (err) {
      if (err instanceof VoidTabNotFoundError) return res.status(404).json({ error: err.message });
      throw err;
    }
  }
);

// The payment routes live in their own modules, grouped by concern; they
// share this /api/tabs prefix. No path here overlaps one of theirs.
tabsRouter.use(tabCheckoutRouter);
tabsRouter.use(tabSplitCheckoutRouter);
tabsRouter.use(tabRefundsRouter);
