// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { getCashDrawerConfig, updateCashDrawerConfig, InvalidCashDrawerConfigError } from "../services/cashDrawerConfigService.js";
import { kickDrawer } from "../printing/CashDrawerService.js";
import { CASH_DRAWER_MODEL_PRESETS } from "../lib/cashDrawerModels.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminCashDrawerRouter = Router();

/** The venue's current drawer config, plus the catalog of selectable presets — everything CashDrawerSetupModal needs in one call. */
adminCashDrawerRouter.get("/cash-drawer/config", async (_req, res) => {
  const config = await getCashDrawerConfig();
  res.json({ config, presets: CASH_DRAWER_MODEL_PRESETS });
});

/**
 * Hardware config, not a sale — gated the same way adminSettings.ts's
 * theme/layout PATCH is: this is exactly the kind of "outside the normal
 * course of operations" action the step-up design is for, distinct from
 * the routine cash-sale/till-open paths in routes/tabs.ts and
 * routes/cashDrawer.ts.
 */
adminCashDrawerRouter.patch(
  "/cash-drawer/config",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_CASH_DRAWER, { action: "update_cash_drawer_config" }),
  async (req, res) => {
    const { modelName, pulsePin, pulseOnMs, pulseOffMs, printerIp } = req.body as {
      modelName?: unknown;
      pulsePin?: unknown;
      pulseOnMs?: unknown;
      pulseOffMs?: unknown;
      printerIp?: unknown;
    };
    try {
      const config = await updateCashDrawerConfig({
        modelName: typeof modelName === "string" ? modelName : undefined,
        pulsePin: typeof pulsePin === "number" ? pulsePin : undefined,
        pulseOnMs: typeof pulseOnMs === "number" ? pulseOnMs : undefined,
        pulseOffMs: typeof pulseOffMs === "number" ? pulseOffMs : undefined,
        printerIp: typeof printerIp === "string" ? printerIp : undefined,
      });
      res.json(config);
    } catch (err) {
      if (err instanceof InvalidCashDrawerConfigError) return res.status(400).json({ error: err.message });
      throw err;
    }
  }
);

/** Fires the configured pulse without any sale/adjustment behind it — lets staff confirm the drawer actually pops during setup. Same privilege as config changes, not a separate one: it's part of the same "am I set up correctly" workflow. */
adminCashDrawerRouter.post(
  "/cash-drawer/test-kick",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_CASH_DRAWER, { action: "test_kick_cash_drawer" }),
  async (_req, res) => {
    const config = await getCashDrawerConfig();
    const result = await kickDrawer(config);
    res.json(result);
  }
);
