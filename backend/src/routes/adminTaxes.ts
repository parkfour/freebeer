// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { listTaxes, createTax, updateTax, InvalidTaxError, TaxNotFoundError } from "../services/taxService.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminTaxesRouter = Router();

// Same split as adminTaxCategories.ts: listing is routine staff visibility,
// writes need the privilege. No DELETE: retire a tax with active: false, since
// past payments' tax lines name it.
adminTaxesRouter.get("/taxes", staffNetworkOnly, async (_req, res) => {
  res.json(await listTaxes());
});

const gate = [staffNetworkOnly, requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "manage_taxes" })];

function pickInput(body: unknown) {
  const { name, kind, amount, compound, sortOrder, active } = (body ?? {}) as Record<string, unknown>;
  return { name, kind, amount, compound, sortOrder, active };
}

adminTaxesRouter.post("/taxes", ...gate, async (req, res) => {
  try {
    res.status(201).json(await createTax(pickInput(req.body)));
  } catch (err) {
    if (err instanceof InvalidTaxError) return res.status(400).json({ error: err.message });
    throw err;
  }
});

adminTaxesRouter.patch<{ id: string }>("/taxes/:id", ...gate, async (req, res) => {
  try {
    res.json(await updateTax(req.params.id, pickInput(req.body)));
  } catch (err) {
    if (err instanceof TaxNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof InvalidTaxError) return res.status(400).json({ error: err.message });
    throw err;
  }
});
