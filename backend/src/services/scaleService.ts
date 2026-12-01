// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { prisma } from "../lib/prisma.js";
import { publishMqtt } from "../mqtt/scaleListener.js";
import { emitScaleAnnounced, emitScalesUpdated } from "../sockets/io.js";

export interface ScaleAnnounceInput {
  mac: string;
  ip?: string;
  chip?: string;
  flashMb?: number;
  hardwareSpec?: string;
  firmwareVersion?: string;
  tapNumber?: number | null;
  bootReason?: string;
  rssi?: number;
  calibrationFactor?: number;
}

export interface ScaleWithTapInfo {
  id: string;
  tapNumber: number | null;
  macAddress: string;
  hardwareSpec: string | null;
  firmwareVersion: string;
  ipAddress: string | null;
  bootReason: string | null;
  rssi: number | null;
  lastSeenAt: Date | null;
  lastWeightLbs: number | null;
  calibrationFactor: number;
  createdAt: Date;
  updatedAt: Date;
  tap?: {
    id: string;
    beerName: string;
    style: string;
    remainingOz: number;
    kegCapacityOz: number;
    tareWeightLbs: number | null;
    finalGravity: number | null;
    temperatureC: number | null;
  } | null;
}

/** What the Keg Scales screen may show anyone on the staff network: never the password itself. */
export async function getScaleWifiSummary(): Promise<{ ssid: string | null; hasPassword: boolean }> {
  const venue = await prisma.venueSettings.findUnique({ where: { id: "global" } });
  return { ssid: venue?.scaleWifiSsid ?? null, hasPassword: Boolean(venue?.scaleWifiPassword) };
}

/** The saved Wi-Fi network and password, for writing to a scale over USB. Behind a manager login (adminScales.ts). */
export async function getScaleWifiCredentials(): Promise<{ ssid: string; password: string } | null> {
  const venue = await prisma.venueSettings.findUnique({ where: { id: "global" } });
  if (!venue?.scaleWifiSsid) return null;
  return { ssid: venue.scaleWifiSsid, password: venue.scaleWifiPassword ?? "" };
}

export async function updateScaleWifiConfig(input: { ssid?: string; password?: string }) {
  const data = {
    ...(input.ssid !== undefined ? { scaleWifiSsid: input.ssid.trim() || null } : {}),
    // An empty password field means "leave it as it is", since the screen never shows the saved one.
    ...(input.password ? { scaleWifiPassword: input.password } : {}),
  };
  await prisma.venueSettings.upsert({ where: { id: "global" }, create: { id: "global", ...data }, update: data });
  return getScaleWifiSummary();
}

/**
 * Records a scale's boot/heartbeat report (or its registration from the
 * Keg Scales screen). The board owns its tap number and calibration, so
 * whatever it reports wins; claiming a tap unpairs any other scale on it.
 */
export async function announceScale(input: ScaleAnnounceInput) {
  const macAddress = input.mac.trim().toUpperCase();
  const hardwareSpec =
    input.hardwareSpec ?? (input.chip ? `${input.chip}${input.flashMb ? ` (${input.flashMb}MB)` : ""}` : undefined);
  const tapNumber = typeof input.tapNumber === "number" ? input.tapNumber : undefined;

  const scale = await prisma.$transaction(async (tx) => {
    if (tapNumber !== undefined) {
      await tx.scale.updateMany({ where: { tapNumber, NOT: { macAddress } }, data: { tapNumber: null } });
    }
    const reported = {
      ...(tapNumber !== undefined ? { tapNumber } : {}),
      ...(hardwareSpec ? { hardwareSpec } : {}),
      ...(input.firmwareVersion ? { firmwareVersion: input.firmwareVersion } : {}),
      ...(input.ip ? { ipAddress: input.ip } : {}),
      ...(input.bootReason ? { bootReason: input.bootReason } : {}),
      ...(input.rssi !== undefined ? { rssi: input.rssi } : {}),
      ...(input.calibrationFactor !== undefined ? { calibrationFactor: input.calibrationFactor } : {}),
      lastSeenAt: new Date(),
    };
    return tx.scale.upsert({ where: { macAddress }, create: { macAddress, ...reported }, update: reported });
  });

  emitScaleAnnounced(scale);
  emitScalesUpdated();

  return { status: "ok", scaleId: scale.id, tapNumber: scale.tapNumber, firmwareVersion: scale.firmwareVersion };
}

export async function listScales(): Promise<ScaleWithTapInfo[]> {
  const scales = await prisma.scale.findMany({
    orderBy: [{ tapNumber: "asc" }, { createdAt: "desc" }],
  });

  const tapNumbers = scales.map((s) => s.tapNumber).filter((n): n is number => n !== null);
  const taps = await prisma.tap.findMany({
    where: { tapNumber: { in: tapNumbers } },
  });
  const tapsByNumber = new Map(taps.map((t) => [t.tapNumber, t]));

  return scales.map((s) => {
    const tap = s.tapNumber ? tapsByNumber.get(s.tapNumber) : null;
    return {
      ...s,
      tap: tap
        ? {
            id: tap.id,
            beerName: tap.beerName,
            style: tap.style,
            remainingOz: tap.remainingOz,
            kegCapacityOz: tap.kegCapacityOz,
            tareWeightLbs: tap.tareWeightLbs,
            finalGravity: tap.finalGravity,
            temperatureC: tap.temperatureC,
          }
        : null,
    };
  });
}

export async function getScale(id: string) {
  return prisma.scale.findUnique({ where: { id } });
}

export async function deleteScale(id: string) {
  const deleted = await prisma.scale.delete({ where: { id } });
  emitScalesUpdated();
  return deleted;
}

/** A path, not a URL: the board prefixes the server address it already uses (see esp32-scale.ino's performOtaUpdate). */
const FIRMWARE_PATH = "/api/scales/firmware/latest";

export async function triggerScaleOta(id: string, firmwareUrl?: string) {
  const scale = await prisma.scale.findUnique({ where: { id } });
  if (!scale) throw new Error("Scale not found");

  const url = firmwareUrl ?? FIRMWARE_PATH;
  const otaPayload = JSON.stringify({
    cmd: "ota",
    url,
    targetMac: scale.macAddress,
    version: "latest",
    timestamp: Date.now(),
  });

  if (scale.tapNumber) {
    await publishMqtt(`taproom/scales/tap/${scale.tapNumber}/ota`, otaPayload);
  }
  await publishMqtt(`taproom/scales/${scale.macAddress}/ota`, otaPayload);

  return {
    triggered: true,
    scaleId: scale.id,
    macAddress: scale.macAddress,
    tapNumber: scale.tapNumber,
    url,
  };
}

export async function triggerAllScalesOta(firmwareUrl?: string) {
  const scales = await prisma.scale.findMany();
  const url = firmwareUrl ?? FIRMWARE_PATH;
  const otaPayload = JSON.stringify({
    cmd: "ota",
    url,
    version: "latest",
    timestamp: Date.now(),
  });

  await publishMqtt(`taproom/scales/all/ota`, otaPayload);
  for (const scale of scales) {
    if (scale.tapNumber) {
      await publishMqtt(`taproom/scales/tap/${scale.tapNumber}/ota`, otaPayload);
    }
    await publishMqtt(`taproom/scales/${scale.macAddress}/ota`, otaPayload);
  }

  return {
    triggered: true,
    count: scales.length,
    url,
  };
}
