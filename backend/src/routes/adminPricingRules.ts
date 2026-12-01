// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  listPricingRules,
  createPricingRule,
  updatePricingRule,
  deletePricingRule,
  setManualActivation,
  InvalidPricingRuleError,
  PricingRuleNotFoundError,
  NotAManualRuleError,
  type PricingRuleInput,
} from "../services/pricingRuleService.js";
import { emitPricingRulesUpdated } from "../sockets/io.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminPricingRulesRouter = Router();

/**
 * Same GET/write split as adminSettings.ts and adminCashDrawer.ts, not
 * adminPrivileges.ts's "gate everything" — and for a concrete reason
 * beyond consistency: requirePrivilege reads credentials from the
 * request body, and a browser's fetch() cannot send a body on GET at
 * all (a hard platform restriction, not a style choice) — so a gated
 * list GET could never actually be called from the frontend. Viewing
 * which rules exist is routine staff visibility anyway (a bartender
 * checking whether happy hour is configured); only writes are privileged.
 */
adminPricingRulesRouter.get("/pricing-rules", staffNetworkOnly, async (_req, res) => {
  res.json(await listPricingRules());
});

const gate = [staffNetworkOnly, requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "manage_pricing_rules" })];

function parseRuleInput(body: unknown): PricingRuleInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.name !== "string" || !b.name.trim()) return { error: "name is required." };
  if (typeof b.scopeType !== "string") return { error: "scopeType is required." };
  if (typeof b.scheduleType !== "string") return { error: "scheduleType is required." };
  if (typeof b.discountType !== "string") return { error: "discountType is required." };
  if (typeof b.discountValue !== "number") return { error: "discountValue must be a number." };

  return {
    name: b.name.trim(),
    active: typeof b.active === "boolean" ? b.active : undefined,
    scopeType: b.scopeType as PricingRuleInput["scopeType"],
    categoryScope: typeof b.categoryScope === "string" ? (b.categoryScope as PricingRuleInput["categoryScope"]) : undefined,
    tapId: typeof b.tapId === "string" ? b.tapId : undefined,
    itemId: typeof b.itemId === "string" ? b.itemId : undefined,
    variantId: typeof b.variantId === "string" ? b.variantId : undefined,
    scheduleType: b.scheduleType as PricingRuleInput["scheduleType"],
    recurringDaysOfWeek: Array.isArray(b.recurringDaysOfWeek) ? (b.recurringDaysOfWeek as number[]) : undefined,
    recurringStartTime: typeof b.recurringStartTime === "string" ? b.recurringStartTime : undefined,
    recurringEndTime: typeof b.recurringEndTime === "string" ? b.recurringEndTime : undefined,
    rangeStart: typeof b.rangeStart === "string" ? new Date(b.rangeStart) : undefined,
    rangeEnd: typeof b.rangeEnd === "string" ? new Date(b.rangeEnd) : undefined,
    discountType: b.discountType as PricingRuleInput["discountType"],
    discountValue: b.discountValue,
  };
}

adminPricingRulesRouter.post("/pricing-rules", ...gate, async (req, res) => {
  const input = parseRuleInput(req.body);
  if ("error" in input) return res.status(400).json({ error: input.error });
  try {
    const rule = await createPricingRule(input);
    emitPricingRulesUpdated();
    res.status(201).json(rule);
  } catch (err) {
    if (err instanceof InvalidPricingRuleError) return res.status(400).json({ error: err.message });
    throw err;
  }
});

adminPricingRulesRouter.patch<{ id: string }>("/pricing-rules/:id", ...gate, async (req, res) => {
  const input = parseRuleInput(req.body);
  if ("error" in input) return res.status(400).json({ error: input.error });
  try {
    const rule = await updatePricingRule(req.params.id, input);
    emitPricingRulesUpdated();
    res.json(rule);
  } catch (err) {
    if (err instanceof PricingRuleNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof InvalidPricingRuleError) return res.status(400).json({ error: err.message });
    throw err;
  }
});

adminPricingRulesRouter.delete<{ id: string }>("/pricing-rules/:id", ...gate, async (req, res) => {
  try {
    await deletePricingRule(req.params.id);
    emitPricingRulesUpdated();
    res.status(204).end();
  } catch (err) {
    if (err instanceof PricingRuleNotFoundError) return res.status(404).json({ error: err.message });
    throw err;
  }
});

async function handleManualToggle(req: import("express").Request<{ id: string }>, res: import("express").Response, on: boolean) {
  const { expiresAt } = (req.body ?? {}) as { expiresAt?: unknown };
  try {
    const rule = await setManualActivation(req.params.id, on, typeof expiresAt === "string" ? new Date(expiresAt) : undefined);
    emitPricingRulesUpdated();
    res.json(rule);
  } catch (err) {
    if (err instanceof PricingRuleNotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof NotAManualRuleError) return res.status(409).json({ error: err.message });
    throw err;
  }
}

/** "Kick the keg" starting right now — the manual on/off the user specifically asked for since a keg going flat isn't calendar-predictable. */
adminPricingRulesRouter.post<{ id: string }>("/pricing-rules/:id/activate", ...gate, (req, res) => handleManualToggle(req, res, true));
adminPricingRulesRouter.post<{ id: string }>("/pricing-rules/:id/deactivate", ...gate, (req, res) => handleManualToggle(req, res, false));
