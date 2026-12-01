// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import {
  listScales,
  getScale,
  announceScale,
  deleteScale,
  triggerScaleOta,
  triggerAllScalesOta,
  getScaleWifiSummary,
  getScaleWifiCredentials,
  updateScaleWifiConfig,
} from "../services/scaleService.js";
import { staffNetworkOnly } from "../middleware/staffNetworkOnly.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminScalesRouter = Router();

const gate = [
  staffNetworkOnly,
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "manage_scales" }),
];

// The network name and whether a password is saved: never the password.
adminScalesRouter.get("/wifi", staffNetworkOnly, async (_req, res) => {
  res.json(await getScaleWifiSummary());
});

// The password itself, only to write it to a scale over USB (AddScaleModal),
// so behind a manager login like every other venue-config write. A POST
// because requirePrivilege reads the credentials from the body.
adminScalesRouter.post("/wifi/credentials", ...gate, async (_req, res) => {
  const credentials = await getScaleWifiCredentials();
  if (!credentials) return res.status(409).json({ error: "Save the scales' Wi-Fi network first." });
  res.json(credentials);
});

// Update scale Wi-Fi configuration
adminScalesRouter.patch("/wifi", ...gate, async (req, res) => {
  const { ssid, password } = (req.body ?? {}) as { ssid?: unknown; password?: unknown };
  res.json(
    await updateScaleWifiConfig({
      ssid: typeof ssid === "string" ? ssid : undefined,
      password: typeof password === "string" ? password : undefined,
    })
  );
});

// List all scales with associated tap info
adminScalesRouter.get("/", staffNetworkOnly, async (_req, res) => {
  try {
    const scales = await listScales();
    res.json(scales);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Get a single scale
adminScalesRouter.get<{ id: string }>("/:id", staffNetworkOnly, async (req, res) => {
  try {
    const scale = await getScale(req.params.id);
    if (!scale) return res.status(404).json({ error: "Scale not found" });
    res.json(scale);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Register a scale from the Keg Scales screen (USB setup, or a typed-in MAC).
adminScalesRouter.post("/", ...gate, async (req, res) => {
  const { mac, macAddress, hardwareSpec, firmwareVersion, tapNumber } = (req.body ?? {}) as Record<string, unknown>;

  const macVal = typeof mac === "string" ? mac : typeof macAddress === "string" ? macAddress : "";
  if (!macVal.trim()) {
    return res.status(400).json({ error: "MAC address is required" });
  }

  try {
    const result = await announceScale({
      mac: macVal,
      hardwareSpec: typeof hardwareSpec === "string" ? hardwareSpec : undefined,
      firmwareVersion: typeof firmwareVersion === "string" ? firmwareVersion : undefined,
      tapNumber: typeof tapNumber === "number" ? tapNumber : null,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Unpair / delete scale
adminScalesRouter.delete<{ id: string }>("/:id", ...gate, async (req, res) => {
  try {
    await deleteScale(req.params.id);
    res.status(204).send();
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});

// Trigger OTA update for a single scale
adminScalesRouter.post<{ id: string }>("/:id/ota", ...gate, async (req, res) => {
  const { firmwareUrl } = (req.body ?? {}) as { firmwareUrl?: string };
  try {
    const result = await triggerScaleOta(req.params.id, firmwareUrl);
    res.json(result);
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});

// Trigger OTA update for all scales
adminScalesRouter.post("/ota-all", ...gate, async (req, res) => {
  const { firmwareUrl } = (req.body ?? {}) as { firmwareUrl?: string };
  try {
    const result = await triggerAllScalesOta(firmwareUrl);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
