// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { openDrawerPulse } from "./escpos.js";
import { sendBufferToPrinter, type PrinterSocketConnector } from "./PrinterSocketClient.js";

export interface CashDrawerKickConfig {
  printerIp: string;
  pulsePin: number;
  pulseOnMs: number;
  pulseOffMs: number;
}

export interface CashDrawerKickResult {
  kicked: boolean;
  error?: string;
}

/**
 * Sends the drawer kick pulse to the receipt printer's LAN IP, the same
 * way PrinterService sends a receipt buffer — reusing sendBufferToPrinter
 * rather than opening a second kind of hardware connection, since the
 * drawer has no network presence of its own (see CashDrawerConfig's doc
 * comment in schema.prisma).
 *
 * Unlike a receipt, a failed kick is never queued for retry: a drawer
 * kick is a one-shot physical action tied to the exact moment of a sale
 * or adjustment, not something meaningful to replay later. A failure is
 * caught and returned, never thrown — a cash sale that's already been
 * rung up shouldn't fail just because the printer happened to be
 * offline; staff can always open the drawer with its physical key.
 */
export async function kickDrawer(
  config: CashDrawerKickConfig,
  options: { port?: number; timeoutMs?: number; connect?: PrinterSocketConnector } = {}
): Promise<CashDrawerKickResult> {
  const buffer = openDrawerPulse(config.pulsePin === 1 ? 1 : 0, config.pulseOnMs, config.pulseOffMs);
  try {
    await sendBufferToPrinter(config.printerIp, buffer, options);
    return { kicked: true };
  } catch (err) {
    return { kicked: false, error: (err as Error).message };
  }
}

/** Same as kickDrawer — separate name for the "Test" button call site, so intent is clear in logs/tests even though the behavior is identical. */
export const testKick = kickDrawer;
