// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  listPendingKitchenTickets,
  completeKitchenTicket,
  KitchenTicketNotFoundError,
  KitchenTicketNotPendingError,
} from "../services/kitchenService.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";
import { emitKitchenTicketCompleted } from "../sockets/io.js";

export const kitchenRouter = Router();

async function requireKitchenEnabled(res: import("express").Response): Promise<boolean> {
  const { kitchenEnabled } = await getVenueFeatureFlags();
  if (!kitchenEnabled) {
    res.status(403).json({ error: "Kitchen routing is currently disabled." });
    return false;
  }
  return true;
}

/** Kitchen tablet: every pending FOOD ticket awaiting completion — routine work, no privilege required. */
kitchenRouter.get("/", async (_req, res) => {
  if (!(await requireKitchenEnabled(res))) return;
  const tickets = await listPendingKitchenTickets();
  res.json(tickets);
});

kitchenRouter.patch("/:id/complete", async (req, res) => {
  if (!(await requireKitchenEnabled(res))) return;
  try {
    const ticket = await completeKitchenTicket(req.params.id);
    emitKitchenTicketCompleted(ticket);
    res.json(ticket);
  } catch (err) {
    if (err instanceof KitchenTicketNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof KitchenTicketNotPendingError) return res.status(409).json({ error: err.message });
    throw err;
  }
});
