// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  openSession,
  closeSession,
  getCurrentSession,
  recordDrop,
  recordPaidIn,
  recordPaidOut,
  recordNoSale,
  CashDrawerSessionAlreadyOpenError,
  CashDrawerSessionNotFoundError,
  CashDrawerSessionNotOpenError,
} from "../services/cashDrawerSessionService.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const cashDrawerRouter = Router();

// Opening/closing the shared till, and drops/paid-ins, are routine work —
// no requirePrivilege here, consistent with this app's "no login for
// routine sales" posture (see project design notes). Only the two
// loss-prevention-sensitive event types below (no-sale, paid-out) are
// gated.

cashDrawerRouter.get("/sessions/current", async (_req, res) => {
  const session = await getCurrentSession();
  res.json(session);
});

cashDrawerRouter.post("/sessions", async (req, res) => {
  const { startingFloat, staffName } = req.body as { startingFloat?: unknown; staffName?: unknown };
  if (typeof startingFloat !== "number" || !Number.isFinite(startingFloat) || startingFloat < 0) {
    return res.status(400).json({ error: "startingFloat must be a non-negative number" });
  }
  try {
    const session = await openSession(startingFloat, typeof staffName === "string" ? staffName : undefined);
    res.status(201).json(session);
  } catch (err) {
    if (err instanceof CashDrawerSessionAlreadyOpenError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

cashDrawerRouter.patch<{ id: string }>("/sessions/:id/close", async (req, res) => {
  const { countedAmount, staffName } = req.body as { countedAmount?: unknown; staffName?: unknown };
  if (typeof countedAmount !== "number" || !Number.isFinite(countedAmount) || countedAmount < 0) {
    return res.status(400).json({ error: "countedAmount must be a non-negative number" });
  }
  try {
    const session = await closeSession(req.params.id, countedAmount, typeof staffName === "string" ? staffName : undefined);
    res.status(200).json(session);
  } catch (err) {
    if (err instanceof CashDrawerSessionNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof CashDrawerSessionNotOpenError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

function parseAmount(body: unknown): number | null {
  const amount = (body as { amount?: unknown })?.amount;
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? amount : null;
}

cashDrawerRouter.post<{ id: string }>("/sessions/:id/drops", async (req, res) => {
  const amount = parseAmount(req.body);
  if (amount === null) return res.status(400).json({ error: "amount must be a positive number" });
  const { note, staffName } = req.body as { note?: unknown; staffName?: unknown };
  try {
    const event = await recordDrop(req.params.id, amount, typeof note === "string" ? note : undefined, typeof staffName === "string" ? staffName : undefined);
    res.status(201).json(event);
  } catch (err) {
    if (err instanceof CashDrawerSessionNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof CashDrawerSessionNotOpenError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

cashDrawerRouter.post<{ id: string }>("/sessions/:id/paid-in", async (req, res) => {
  const amount = parseAmount(req.body);
  if (amount === null) return res.status(400).json({ error: "amount must be a positive number" });
  const { note, staffName } = req.body as { note?: unknown; staffName?: unknown };
  try {
    const event = await recordPaidIn(req.params.id, amount, typeof note === "string" ? note : undefined, typeof staffName === "string" ? staffName : undefined);
    res.status(201).json(event);
  } catch (err) {
    if (err instanceof CashDrawerSessionNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof CashDrawerSessionNotOpenError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

/** Cash leaving the till outside a refund — the loss-prevention-sensitive counterpart to a drop. Gated: carries a real staffUserId from requirePrivilege, not self-reported. */
cashDrawerRouter.post<{ id: string }>(
  "/sessions/:id/paid-out",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_CASH_DRAWER, { action: "cash_drawer_paid_out", targetType: "CashDrawerSession", targetIdParam: "id" }),
  async (req, res) => {
    const amount = parseAmount(req.body);
    if (amount === null) return res.status(400).json({ error: "amount must be a positive number" });
    const note = (req.body as { note?: unknown }).note;
    if (typeof note !== "string" || !note) {
      return res.status(400).json({ error: "note is required for a paid-out." });
    }
    try {
      const event = await recordPaidOut(req.params.id, amount, note, req.staffUser!.id);
      res.status(201).json(event);
    } catch (err) {
      if (err instanceof CashDrawerSessionNotFoundError) return res.status(404).json({ error: err.message });
      if (err instanceof CashDrawerSessionNotOpenError) return res.status(409).json({ error: err.message });
      throw err;
    }
  }
);

/** Drawer pop with no sale or refund behind it — the classic theft vector. Gated the same way as paid-out. */
cashDrawerRouter.post<{ id: string }>(
  "/sessions/:id/no-sale",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_CASH_DRAWER, { action: "cash_drawer_no_sale", targetType: "CashDrawerSession", targetIdParam: "id" }),
  async (req, res) => {
    const note = (req.body as { note?: unknown }).note;
    if (typeof note !== "string" || !note) {
      return res.status(400).json({ error: "note is required for a no-sale open." });
    }
    try {
      const event = await recordNoSale(req.params.id, note, req.staffUser!.id);
      res.status(201).json(event);
    } catch (err) {
      if (err instanceof CashDrawerSessionNotFoundError) return res.status(404).json({ error: err.message });
      if (err instanceof CashDrawerSessionNotOpenError) return res.status(409).json({ error: err.message });
      throw err;
    }
  }
);
