// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { PrinterService } from "./PrinterService.js";

export { PrinterService } from "./PrinterService.js";
export * from "./escpos.js";

let printerService: PrinterService | null = null;

export function getPrinterService(): PrinterService {
  if (!printerService) {
    printerService = new PrinterService(process.env.PRINTER_IP ?? "127.0.0.1", {
      retryIntervalMs: process.env.PRINTER_RETRY_INTERVAL_MS ? Number(process.env.PRINTER_RETRY_INTERVAL_MS) : undefined,
    });
  }
  return printerService;
}

/** Test hook: inject a specific PrinterService instance (e.g. with a stub connector). */
export function setPrinterService(p: PrinterService): void {
  printerService = p;
}

/** Test hook: clear the cached instance so the next getPrinterService() rebuilds it from env. */
export function resetPrinterService(): void {
  printerService = null;
}

/**
 * Boots the periodic print-queue retry sweep. Supplementary, same as
 * every other background subsystem here — a problem here must never
 * block or crash core POS startup.
 */
export function startPrinterRetrySubsystem(): { stop: () => void } {
  const service = getPrinterService();
  service.start();
  console.log("[printing] Print-queue retry sweep scheduled.");
  return { stop: () => service.stop() };
}
