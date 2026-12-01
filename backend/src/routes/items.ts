// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { TAX_CATEGORY_INCLUDE } from "../lib/pricing.js";
import { Router } from "express";
import type { ItemCategory } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { attachEffectivePricing } from "../services/pricingRuleService.js";
import { filterDisabledPourSizes } from "../services/pourSizeService.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const itemsRouter = Router();

itemsRouter.get("/", async (req, res) => {
  const category = req.query.category as string | undefined;
  const items = await prisma.item.findMany({
    where: category ? { category: category as ItemCategory } : undefined,
    include: { variants: { include: { associatedTap: true } }, taxCategory: TAX_CATEGORY_INCLUDE },
    orderBy: { name: "asc" },
  });
  // Response shape stays the same bare Item[] — attachEffectivePricing
  // only mutates each variant's price/originalPrice/ruleName in place,
  // so every existing consumer (ActionGrid, PourSizeModal, ...) keeps
  // working unchanged. The tap-badge signal lives on GET /api/taps
  // instead (see taps.ts) since taps and items are separate fetches here.
  const { items: pricedItems } = await attachEffectivePricing(items);
  const flags = await getVenueFeatureFlags();
  res.json(filterDisabledPourSizes(pricedItems, flags));
});

/**
 * Deliberately narrow — description/internalNotes only. There's no
 * general item-editing endpoint (name/category/pricing changes have
 * bigger implications, e.g. receipt printing, Toast re-sync) and this
 * isn't meant to become one; it exists purely so staff can set the
 * guest-facing marketing blurb and staff-only notes without going
 * through a full Toast CSV re-import.
 */
itemsRouter.patch("/:id", async (req, res) => {
  const { description, internalNotes } = req.body;
  try {
    const item = await prisma.item.update({
      where: { id: req.params.id },
      data: { description, internalNotes },
      include: { variants: { include: { associatedTap: true } } },
    });
    res.json(item);
  } catch {
    res.status(404).json({ error: "Item not found" });
  }
});

/**
 * Just as narrow-purpose-built as the description/internalNotes PATCH
 * above, and for the same reason — there's deliberately no general
 * item editor. This is the one place an owner assigns which
 * TaxCategory an item belongs to (see Manager Settings' "Tax
 * Categories" section).
 */
itemsRouter.patch<{ id: string }>(
  "/:id/tax-category",
  staffNetworkOnly,
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "set_item_tax_category", targetType: "Item", targetIdParam: "id" }),
  async (req, res) => {
    const { taxCategoryId } = req.body as { taxCategoryId?: unknown };
    if (typeof taxCategoryId !== "string" || !taxCategoryId) {
      return res.status(400).json({ error: "taxCategoryId is required." });
    }
    try {
      const item = await prisma.item.update({
        where: { id: req.params.id },
        data: { taxCategoryId },
        include: { variants: { include: { associatedTap: true } }, taxCategory: TAX_CATEGORY_INCLUDE },
      });
      res.json(item);
    } catch {
      res.status(404).json({ error: "Item or tax category not found" });
    }
  }
);
