// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  getVenueFeatureFlags,
  updateVenueFeatureFlags,
  placeStarterFloorPlan,
  InvalidFeatureFlagsError,
} from "../services/venueFeatureFlagsService.js";
import { emitFeatureFlagsUpdated, emitFloorPlanUpdated, emitPourSizesUpdated } from "../sockets/io.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminFeatureFlagsRouter = Router();

// Deliberately no gating at all, same reasoning as adminSettingsRouter's
// GET /settings: a guest's own phone (possibly on the guest VLAN or the
// public tunnel, not the staff network) needs to read
// atTableOrderingEnabled to know whether to even show ordering UI.
adminFeatureFlagsRouter.get("/feature-flags", async (_req, res) => {
  const flags = await getVenueFeatureFlags();
  res.json(flags);
});

/**
 * Updates the venue's operating-mode toggles and broadcasts them to
 * every connected client — same "global settings change" pattern as
 * adminSettingsRouter's PATCH /settings, gated the same way (route-level
 * staffNetworkOnly + requirePrivilege, not at the mount, so the GET
 * above can stay open). This is venue setup/config, not a routine
 * operation, so it uses the same MANAGE_ADMIN_SETTINGS privilege
 * adminTables.ts already uses for the same category of action rather
 * than a new one.
 */
adminFeatureFlagsRouter.patch(
  "/feature-flags",
  staffNetworkOnly,
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "update_feature_flags" }),
  async (req, res) => {
    const {
      tableServiceEnabled,
      floorPlanEnabled,
      atTableOrderingEnabled,
      kitchenEnabled,
      kitchenTicketMode,
      kitchenPrinterIp,
      flightsEnabled,
      crowlersEnabled,
      growlersEnabled,
      halfPoursEnabled,
      quarterPoursEnabled,
      tabOpenPolicy,
      tabOpenPreauthAmount,
      kioskCheckoutEnabled,
      tipTierLowPercent,
      tipTierMediumPercent,
      tipTierHighPercent,
      signatureRetentionDays,
      bottleDepositEnabled,
      bottleDepositAmount,
    } = req.body as {
      tableServiceEnabled?: unknown;
      floorPlanEnabled?: unknown;
      atTableOrderingEnabled?: unknown;
      kitchenEnabled?: unknown;
      kitchenTicketMode?: unknown;
      kitchenPrinterIp?: unknown;
      flightsEnabled?: unknown;
      crowlersEnabled?: unknown;
      growlersEnabled?: unknown;
      halfPoursEnabled?: unknown;
      quarterPoursEnabled?: unknown;
      tabOpenPolicy?: unknown;
      tabOpenPreauthAmount?: unknown;
      kioskCheckoutEnabled?: unknown;
      tipTierLowPercent?: unknown;
      tipTierMediumPercent?: unknown;
      tipTierHighPercent?: unknown;
      signatureRetentionDays?: unknown;
      bottleDepositEnabled?: unknown;
      bottleDepositAmount?: unknown;
    };

    try {
      const flags = await updateVenueFeatureFlags({
        tableServiceEnabled: typeof tableServiceEnabled === "boolean" ? tableServiceEnabled : undefined,
        floorPlanEnabled: typeof floorPlanEnabled === "boolean" ? floorPlanEnabled : undefined,
        atTableOrderingEnabled: typeof atTableOrderingEnabled === "boolean" ? atTableOrderingEnabled : undefined,
        kitchenEnabled: typeof kitchenEnabled === "boolean" ? kitchenEnabled : undefined,
        kitchenTicketMode: typeof kitchenTicketMode === "string" ? kitchenTicketMode : undefined,
        kitchenPrinterIp: typeof kitchenPrinterIp === "string" ? kitchenPrinterIp : undefined,
        flightsEnabled: typeof flightsEnabled === "boolean" ? flightsEnabled : undefined,
        crowlersEnabled: typeof crowlersEnabled === "boolean" ? crowlersEnabled : undefined,
        growlersEnabled: typeof growlersEnabled === "boolean" ? growlersEnabled : undefined,
        halfPoursEnabled: typeof halfPoursEnabled === "boolean" ? halfPoursEnabled : undefined,
        quarterPoursEnabled: typeof quarterPoursEnabled === "boolean" ? quarterPoursEnabled : undefined,
        tabOpenPolicy: typeof tabOpenPolicy === "string" ? tabOpenPolicy : undefined,
        tabOpenPreauthAmount: typeof tabOpenPreauthAmount === "number" ? tabOpenPreauthAmount : undefined,
        kioskCheckoutEnabled: typeof kioskCheckoutEnabled === "boolean" ? kioskCheckoutEnabled : undefined,
        tipTierLowPercent: typeof tipTierLowPercent === "number" ? tipTierLowPercent : undefined,
        tipTierMediumPercent: typeof tipTierMediumPercent === "number" ? tipTierMediumPercent : undefined,
        tipTierHighPercent: typeof tipTierHighPercent === "number" ? tipTierHighPercent : undefined,
        signatureRetentionDays: typeof signatureRetentionDays === "number" ? signatureRetentionDays : undefined,
        bottleDepositEnabled: typeof bottleDepositEnabled === "boolean" ? bottleDepositEnabled : undefined,
        bottleDepositAmount: typeof bottleDepositAmount === "number" ? bottleDepositAmount : undefined,
      });
      if (floorPlanEnabled === true && (await placeStarterFloorPlan())) emitFloorPlanUpdated();
      emitFeatureFlagsUpdated(flags);
      // A pour-size toggle changing means whatever's already been fetched
      // into taps/items (e.g. a now-hard-blocked variant still sitting in
      // PourSizeModal) is stale — same "everyone just re-fetches" fix
      // PUT /api/taps/:id/pour-sizes uses, cheap enough to fire on every
      // flags change rather than diffing which fields actually moved.
      emitPourSizesUpdated();
      res.json(flags);
    } catch (err) {
      if (err instanceof InvalidFeatureFlagsError) return res.status(400).json({ error: err.message });
      throw err;
    }
  }
);

/**
 * Verifies staff credentials with no side effect beyond the audit log
 * requirePrivilege() itself already writes — the whole point is the
 * middleware's real check, not this handler. Backs
 * TerminalSetupModal.tsx's save (setting a per-terminal touch/PIN
 * config that has no server-side model at all — see ARCHITECTURE.md's
 * checkout kiosk section): without this, usePrivilegedAction would
 * just be collecting a username+password nobody ever checks, which
 * isn't a real step-up, just the appearance of one.
 */
adminFeatureFlagsRouter.post(
  "/verify-staff-credentials",
  staffNetworkOnly,
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "verify_staff_credentials" }),
  (_req, res) => {
    res.status(204).end();
  }
);
