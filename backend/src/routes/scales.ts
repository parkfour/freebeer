// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { announceScale } from "../services/scaleService.js";
import { notOnDemo } from "../lib/demoMode.js";

/**
 * The scales' own endpoints. Mounted behind staffNetworkOnly (app.ts):
 * scales sit on the staff Wi-Fi and carry no credentials, so the network
 * is the only gate, the same trust the MQTT broker already extends them.
 */
export const scalesRouter = Router();

// Scales post here as soon as they boot and connect to Wi-Fi, and every 5 minutes as a heartbeat.
scalesRouter.post("/announce", notOnDemo("there are no real scales to announce."), async (req, res) => {
  const {
    mac,
    mac_address,
    ip,
    ip_address,
    chip,
    flash_mb,
    flashMb,
    hardware_spec,
    hardwareSpec,
    firmware_version,
    firmwareVersion,
    tap_id,
    tapNumber,
    boot_reason,
    bootReason,
    rssi,
    calibration_factor,
    calibrationFactor,
  } = (req.body ?? {}) as Record<string, unknown>;

  const macValue = (typeof mac === "string" ? mac : typeof mac_address === "string" ? mac_address : "").trim();
  if (!macValue) {
    return res.status(400).json({ error: "mac (or mac_address) is required" });
  }

  const tap =
    typeof tapNumber === "number"
      ? tapNumber
      : typeof tap_id === "number"
        ? tap_id
        : undefined;

  try {
    const result = await announceScale({
      mac: macValue,
      ip: typeof ip === "string" ? ip : typeof ip_address === "string" ? ip_address : undefined,
      chip: typeof chip === "string" ? chip : undefined,
      flashMb: typeof flashMb === "number" ? flashMb : typeof flash_mb === "number" ? flash_mb : undefined,
      hardwareSpec: typeof hardwareSpec === "string" ? hardwareSpec : typeof hardware_spec === "string" ? hardware_spec : undefined,
      firmwareVersion: typeof firmwareVersion === "string" ? firmwareVersion : typeof firmware_version === "string" ? firmware_version : undefined,
      tapNumber: tap,
      bootReason: typeof bootReason === "string" ? bootReason : typeof boot_reason === "string" ? boot_reason : undefined,
      rssi: typeof rssi === "number" ? rssi : undefined,
      calibrationFactor: typeof calibrationFactor === "number" ? calibrationFactor : typeof calibration_factor === "number" ? calibration_factor : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// The firmware a scale fetches for an over-the-air update. backend/Dockerfile
// copies the repo's hardware/firmware/ into the image (see its README for
// building the .bin); in development it's read straight from the repo.
const FIRMWARE_CANDIDATES = ["hardware/firmware/esp32-scale.bin", "../hardware/firmware/esp32-scale.bin"];

scalesRouter.get("/firmware/latest", (_req, res) => {
  const file = FIRMWARE_CANDIDATES.map((rel) => path.resolve(process.cwd(), rel)).find((candidate) => fs.existsSync(candidate));
  if (!file) {
    return res.status(404).json({ error: "No scale firmware on this server. See hardware/firmware/README.md." });
  }
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", 'attachment; filename="esp32-scale.bin"');
  fs.createReadStream(file).pipe(res);
});
