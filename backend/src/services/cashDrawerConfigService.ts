// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { CashDrawerConfig } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { findCashDrawerModelPreset } from "../lib/cashDrawerModels.js";

export class InvalidCashDrawerConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidCashDrawerConfigError";
  }
}

// Same fixed-id singleton pattern as systemSettingsService.ts — one row
// for the whole venue, created lazily on first read so there's no
// separate "provision the row" migration step.
const CONFIG_ID = "global";

/** The venue's cash drawer config, lazily creating an unconfigured default row (pointed at the same IP as the receipt printer) on first read. */
export async function getCashDrawerConfig(): Promise<CashDrawerConfig> {
  return prisma.cashDrawerConfig.upsert({
    where: { id: CONFIG_ID },
    update: {},
    create: { id: CONFIG_ID, printerIp: process.env.PRINTER_IP ?? "127.0.0.1" },
  });
}

export interface UpdateCashDrawerConfigInput {
  /** Apply a known preset by name (see lib/cashDrawerModels.ts) — mutually exclusive with pulsePin/pulseOnMs/pulseOffMs below. */
  modelName?: string;
  /** Manual pulse config — provide all three together for a custom drawer not in the preset catalog. */
  pulsePin?: number;
  pulseOnMs?: number;
  pulseOffMs?: number;
  printerIp?: string;
}

/**
 * Updates the drawer config either by applying a catalog preset
 * (modelName) or by manual pulse parameters — never both in the same
 * call, since a manual value would otherwise silently override part of
 * a preset it wasn't meant to touch. Either path also flips `configured`
 * to true, which is what CashDrawerSetupModal checks to decide whether
 * to show the setup wizard or the drawer's current state.
 */
export async function updateCashDrawerConfig(input: UpdateCashDrawerConfigInput): Promise<CashDrawerConfig> {
  const manualFieldsGiven = input.pulsePin !== undefined || input.pulseOnMs !== undefined || input.pulseOffMs !== undefined;
  if (input.modelName !== undefined && manualFieldsGiven) {
    throw new InvalidCashDrawerConfigError("Provide either modelName or manual pulse fields, not both.");
  }

  let data: Partial<CashDrawerConfig> = {};

  if (input.modelName !== undefined) {
    const preset = findCashDrawerModelPreset(input.modelName);
    if (!preset) throw new InvalidCashDrawerConfigError(`Unknown cash drawer model "${input.modelName}".`);
    data = { modelName: preset.modelName, pulsePin: preset.pin, pulseOnMs: preset.onMs, pulseOffMs: preset.offMs, configured: true };
  } else if (manualFieldsGiven) {
    if (input.pulsePin === undefined || input.pulseOnMs === undefined || input.pulseOffMs === undefined) {
      throw new InvalidCashDrawerConfigError("Manual config requires pulsePin, pulseOnMs, and pulseOffMs together.");
    }
    if (![0, 1].includes(input.pulsePin)) {
      throw new InvalidCashDrawerConfigError("pulsePin must be 0 or 1.");
    }
    data = { modelName: null, pulsePin: input.pulsePin, pulseOnMs: input.pulseOnMs, pulseOffMs: input.pulseOffMs, configured: true };
  }

  if (input.printerIp !== undefined) {
    data.printerIp = input.printerIp;
  }

  if (Object.keys(data).length === 0) {
    throw new InvalidCashDrawerConfigError("Provide modelName, manual pulse fields, and/or printerIp to update.");
  }

  await getCashDrawerConfig(); // ensures the singleton row exists before this plain update
  return prisma.cashDrawerConfig.update({ where: { id: CONFIG_ID }, data });
}
