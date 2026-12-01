// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { getSalesSummary, getItemSales, getCashReconciliation } from "../services/reportingService.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";
import { businessDayRange } from "../lib/businessDate.js";

export const adminReportsRouter = Router();

// POST, not GET, even though these never mutate anything: requirePrivilege
// reads staffUsername/staffPassword from the request body, the same
// contract every other privileged action in this codebase uses (void,
// refund, admin settings, restore) — and a password has no business in a
// query string or a nonstandard GET body. Revenue data is owner-sensitive
// (see VIEW_REPORTS's description), unlike the routine sales work the
// rest of this app deliberately keeps un-gated, so it gets the same
// step-up re-auth as every other privileged route.
// from/to are normally business dates (YYYY-MM-DD, the venue's own calendar
// days, inclusive), which is what the Reports screen sends. Exact ISO
// timestamps are still accepted for a precise window.
function parseRange(body: unknown): { from: Date; to: Date } | { error: string } {
  const { from, to } = (body ?? {}) as { from?: unknown; to?: unknown };
  if (typeof from !== "string" || typeof to !== "string") {
    return { error: "from and to (ISO date strings) are required." };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from) || /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    // Must be real calendar dates: plain Date parsing would quietly roll
    // 2026-02-30 over into March.
    return businessDayRange(from, to) ?? { error: "from and to must be valid dates." };
  }
  const fromDate = new Date(from);
  const toDate = new Date(to);
  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    return { error: "from and to must be valid dates." };
  }
  return { from: fromDate, to: toDate };
}

adminReportsRouter.post(
  "/reports/sales",
  requirePrivilege(PRIVILEGE_KEYS.VIEW_REPORTS, { action: "view_sales_report" }),
  async (req, res) => {
    const range = parseRange(req.body);
    if ("error" in range) return res.status(400).json({ error: range.error });
    res.json(await getSalesSummary(range.from, range.to));
  }
);

adminReportsRouter.post(
  "/reports/items",
  requirePrivilege(PRIVILEGE_KEYS.VIEW_REPORTS, { action: "view_item_sales_report" }),
  async (req, res) => {
    const range = parseRange(req.body);
    if ("error" in range) return res.status(400).json({ error: range.error });
    res.json(await getItemSales(range.from, range.to));
  }
);

adminReportsRouter.post(
  "/reports/cash",
  requirePrivilege(PRIVILEGE_KEYS.VIEW_REPORTS, { action: "view_cash_reconciliation_report" }),
  async (req, res) => {
    const range = parseRange(req.body);
    if ("error" in range) return res.status(400).json({ error: range.error });
    res.json(await getCashReconciliation(range.from, range.to));
  }
);
