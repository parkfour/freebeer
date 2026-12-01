// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  listPendingGuestOrderRequests,
  fulfillGuestOrderRequest,
  rejectGuestOrderRequest,
  GuestOrderRequestNotFoundError,
  GuestOrderRequestNotPendingError,
} from "../services/guestOrderService.js";
import { TabNotOpenError, InsufficientVolumeError, VariantNotFoundError, PourSizeDisabledError } from "../services/orderService.js";

export const orderRequestsRouter = Router();

/** Bartender rail: every guest order request awaiting Fulfill/Reject. */
orderRequestsRouter.get("/", async (_req, res) => {
  const requests = await listPendingGuestOrderRequests();
  res.json(requests);
});

orderRequestsRouter.patch("/:id/fulfill", async (req, res) => {
  try {
    const request = await fulfillGuestOrderRequest(req.params.id);
    res.json(request);
  } catch (err) {
    if (err instanceof GuestOrderRequestNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof GuestOrderRequestNotPendingError) return res.status(409).json({ error: err.message });
    if (err instanceof TabNotOpenError) return res.status(409).json({ error: err.message });
    if (err instanceof InsufficientVolumeError) return res.status(409).json({ error: err.message });
    if (err instanceof VariantNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof PourSizeDisabledError) return res.status(403).json({ error: err.message });
    throw err;
  }
});

orderRequestsRouter.patch("/:id/reject", async (req, res) => {
  const { reason } = (req.body ?? {}) as { reason?: unknown };
  try {
    const request = await rejectGuestOrderRequest(
      req.params.id,
      typeof reason === "string" ? reason : undefined
    );
    res.json(request);
  } catch (err) {
    if (err instanceof GuestOrderRequestNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof GuestOrderRequestNotPendingError) return res.status(409).json({ error: err.message });
    throw err;
  }
});
