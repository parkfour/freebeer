// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { getVenueSettings, updateVenueSettings, InvalidVenueSettingsError } from "../services/venueSettingsService.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

// Manager Settings -> Checkout & Payments: brewery name/address on receipts,
// and the receipt printer's address.
export const adminVenueSettingsRouter = Router();

adminVenueSettingsRouter.get("/venue-settings", staffNetworkOnly, (_req, res) => {
  res.json(getVenueSettings());
});

adminVenueSettingsRouter.patch(
  "/venue-settings",
  staffNetworkOnly,
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "update_venue_settings" }),
  async (req, res) => {
    const { breweryName, breweryAddress, printerIp } = (req.body ?? {}) as Record<string, unknown>;
    try {
      res.json(await updateVenueSettings({ breweryName, breweryAddress, printerIp }));
    } catch (err) {
      if (err instanceof InvalidVenueSettingsError) return res.status(400).json({ error: err.message });
      throw err;
    }
  }
);
