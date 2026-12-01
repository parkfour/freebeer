// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  getPaymentSettingsView,
  updatePaymentSettings,
  listStripeReaders,
  getSquareSetup,
  createSquareDeviceCode,
  InvalidPaymentSettingsError,
  ProcessorLookupError,
} from "../services/paymentSettingsService.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";
import { notOnDemo } from "../lib/demoMode.js";

// Manager Settings -> Payments. The GET is routine staff visibility (it never
// returns a secret); everything else, including asking the processor which
// readers exist, needs MANAGE_PAYMENTS, since these keys decide whose bank
// account card payments land in.
export const adminPaymentSettingsRouter = Router();

adminPaymentSettingsRouter.get("/payment-settings", staffNetworkOnly, async (_req, res) => {
  res.json(await getPaymentSettingsView());
});

const gate = (action: string) => [
  staffNetworkOnly,
  notOnDemo("card payments stay in practice mode, so nobody's real card can be charged here."),
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_PAYMENTS, { action }),
];

function sendError(res: import("express").Response, err: unknown) {
  if (err instanceof InvalidPaymentSettingsError) return res.status(400).json({ error: err.message });
  if (err instanceof ProcessorLookupError) return res.status(502).json({ error: err.message });
  throw err;
}

adminPaymentSettingsRouter.patch("/payment-settings", ...gate("update_payment_settings"), async (req, res) => {
  const { staffUsername: _u, staffPassword: _p, ...input } = (req.body ?? {}) as Record<string, unknown>;
  try {
    res.json(await updatePaymentSettings(input));
  } catch (err) {
    sendError(res, err);
  }
});

adminPaymentSettingsRouter.post("/payment-settings/stripe-readers", ...gate("list_stripe_readers"), async (_req, res) => {
  try {
    res.json(await listStripeReaders());
  } catch (err) {
    sendError(res, err);
  }
});

adminPaymentSettingsRouter.post("/payment-settings/square-setup", ...gate("list_square_devices"), async (_req, res) => {
  try {
    res.json(await getSquareSetup());
  } catch (err) {
    sendError(res, err);
  }
});

adminPaymentSettingsRouter.post("/payment-settings/square-device-code", ...gate("create_square_device_code"), async (req, res) => {
  try {
    res.status(201).json(await createSquareDeviceCode((req.body ?? {}).locationId));
  } catch (err) {
    sendError(res, err);
  }
});
