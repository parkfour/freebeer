// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  listTaxCategories,
  createTaxCategory,
  updateTaxCategory,
  deleteTaxCategory,
  InvalidTaxCategoryError,
  TaxCategoryNotFoundError,
  TaxCategoryInUseError,
  NoDefaultTaxCategoryWouldRemainError,
} from "../services/taxCategoryService.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminTaxCategoriesRouter = Router();

/**
 * GET is routine staff visibility (same reasoning as
 * adminPricingRules.ts's identical split — a browser fetch() can't
 * send a body on GET at all, so a privilege-gated list GET could never
 * actually be called); only writes are privileged.
 */
adminTaxCategoriesRouter.get("/tax-categories", staffNetworkOnly, async (_req, res) => {
  res.json(await listTaxCategories());
});

const gate = [staffNetworkOnly, requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "manage_tax_categories" })];

function parseInput(body: unknown): { name?: string; taxIds?: unknown; isDefault?: boolean } {
  const b = (body ?? {}) as Record<string, unknown>;
  return {
    name: typeof b.name === "string" ? b.name : undefined,
    taxIds: b.taxIds,
    isDefault: typeof b.isDefault === "boolean" ? b.isDefault : undefined,
  };
}

adminTaxCategoriesRouter.post("/tax-categories", ...gate, async (req, res) => {
  const input = parseInput(req.body);
  if (input.name === undefined) return res.status(400).json({ error: "name is required." });
  try {
    const category = await createTaxCategory({ name: input.name, taxIds: input.taxIds, isDefault: input.isDefault });
    res.status(201).json(category);
  } catch (err) {
    if (err instanceof InvalidTaxCategoryError) return res.status(400).json({ error: err.message });
    throw err;
  }
});

adminTaxCategoriesRouter.patch<{ id: string }>("/tax-categories/:id", ...gate, async (req, res) => {
  const input = parseInput(req.body);
  try {
    const category = await updateTaxCategory(req.params.id, input);
    res.json(category);
  } catch (err) {
    if (err instanceof TaxCategoryNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof InvalidTaxCategoryError) return res.status(400).json({ error: err.message });
    if (err instanceof NoDefaultTaxCategoryWouldRemainError) return res.status(409).json({ error: err.message });
    throw err;
  }
});

adminTaxCategoriesRouter.delete<{ id: string }>("/tax-categories/:id", ...gate, async (req, res) => {
  try {
    await deleteTaxCategory(req.params.id);
    res.status(204).end();
  } catch (err) {
    if (err instanceof TaxCategoryNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof TaxCategoryInUseError) return res.status(409).json({ error: err.message });
    if (err instanceof NoDefaultTaxCategoryWouldRemainError) return res.status(409).json({ error: err.message });
    throw err;
  }
});
