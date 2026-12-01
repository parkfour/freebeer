// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { getSystemSettings, updateSystemSettings, InvalidSettingsError } from "../services/systemSettingsService.js";
import { emitSystemConfigUpdated } from "../sockets/io.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminSettingsRouter = Router();

// Deliberately no gating at all: every device — bartender rail, guest
// phones — reads this to know the current venue-wide theme/layout
// (ThemeProvider.tsx). See the comment in app.ts's mount for why this
// route specifically stays open while the rest of /api/admin doesn't.
adminSettingsRouter.get("/settings", async (_req, res) => {
  const settings = await getSystemSettings();
  res.json(settings);
});

/**
 * Updates the venue-wide theme/layout and broadcasts it to every
 * connected client via Socket.io — this is what makes the setting
 * "global" in practice: every open terminal (including the one that just
 * made this request, which has its own separate socket connection)
 * applies the new preset from the same broadcast, rather than the acting
 * client special-casing its own change.
 *
 * Gated at the route level (not the app.ts mount, unlike adminBackup) so
 * the GET above can stay ungated: staffNetworkOnly (network edge, same
 * as every other admin route) plus requirePrivilege — this is the one
 * *write* on this route, and it's exactly the kind of "outside the
 * normal course of operations" action the step-up design is for.
 */
adminSettingsRouter.patch(
  "/settings",
  staffNetworkOnly,
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "update_system_settings" }),
  async (req, res) => {
    const { themePreset, layoutPreset } = req.body as { themePreset?: unknown; layoutPreset?: unknown };
    if (themePreset === undefined && layoutPreset === undefined) {
      return res.status(400).json({ error: "Provide themePreset and/or layoutPreset to update." });
    }

    try {
      const settings = await updateSystemSettings({
        themePreset: typeof themePreset === "string" ? themePreset : undefined,
        layoutPreset: typeof layoutPreset === "string" ? layoutPreset : undefined,
      });
      emitSystemConfigUpdated(settings);
      res.json(settings);
    } catch (err) {
      if (err instanceof InvalidSettingsError) return res.status(400).json({ error: err.message });
      throw err;
    }
  }
);
