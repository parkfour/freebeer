// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { prisma } from "../lib/prisma.js";

/**
 * The staff-reachable bar-seat list, for the floor map's tap-to-open/
 * find flow — same shape and reasoning as tables.ts's staff list
 * (routine work, un-gated beyond staffNetworkOnly at the mount).
 * Unlike tables.ts, this is NOT gated by tableServiceEnabled: bar
 * seats are the bartender's own domain and already work with table
 * service switched off (see tabs.ts POST / and its "nameless walk-up
 * tab always works" comment — seats are the map's UI for exactly
 * that flow).
 */
export const seatsRouter = Router();

seatsRouter.get("/", async (_req, res) => {
  const seats = await prisma.seat.findMany({ orderBy: { seatNumber: "asc" }, select: { id: true, seatNumber: true, posRow: true, posCol: true } });
  res.json(seats);
});
