// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";

/**
 * The staff-reachable table list — routine work (a server picking which
 * table to walk up to), not venue configuration, so unlike
 * adminTablesRouter this is un-gated beyond the network edge
 * (staffNetworkOnly, applied at the mount in app.ts) and deliberately
 * omits `qrToken`: a roaming handheld has no reason to see the secret
 * that protects a table's guest-facing ordering link.
 *
 * Occupancy isn't joined in here — the frontend already fetches
 * GET /api/tabs and can cross-reference tableNumber client-side, so this
 * stays a plain, cacheable table list rather than a bespoke join.
 */
export const tablesRouter = Router();

tablesRouter.get("/", async (_req, res) => {
  const { tableServiceEnabled } = await getVenueFeatureFlags();
  if (!tableServiceEnabled) {
    return res.status(403).json({ error: "Table service is currently disabled." });
  }
  const tables = await prisma.table.findMany({
    orderBy: { tableNumber: "asc" },
    select: { id: true, tableNumber: true, posRow: true, posCol: true },
  });
  res.json(tables);
});
