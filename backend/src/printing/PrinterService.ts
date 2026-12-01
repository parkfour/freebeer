// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { prisma } from "../lib/prisma.js";
import { buildReceiptBuffer, type ReceiptData } from "./escpos.js";
import { sendBufferToPrinter, type PrinterSocketConnector } from "./PrinterSocketClient.js";

export interface PrintReceiptResult {
  printed: boolean;
  queued: boolean;
  printJobId: string;
}

const DEFAULT_RETRY_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes — a queued receipt shouldn't sit long after the printer's back

export class PrinterService {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private printerIp: string,
    private options: { port?: number; timeoutMs?: number; connect?: PrinterSocketConnector; retryIntervalMs?: number } = {}
  ) {}

  /** The owner changed the printer's address in Manager Settings. */
  setPrinterIp(printerIp: string): void {
    this.printerIp = printerIp;
  }

  /**
   * Builds the ESC/POS receipt buffer and attempts to send it straight to
   * the printer's LAN IP on port 9100. If the printer is offline or
   * unreachable, the raw buffer is logged to the `print_jobs` table
   * (status FAILED) instead of being lost, so it can be reprinted once the
   * printer is back online. A successful send is logged as PRINTED for an
   * audit trail either way.
   */
  async printReceipt(tabId: string, receipt: ReceiptData): Promise<PrintReceiptResult> {
    const buffer = buildReceiptBuffer(receipt);

    try {
      await sendBufferToPrinter(this.printerIp, buffer, this.options);
      const job = await prisma.printJob.create({
        data: {
          tabId,
          printerIp: this.printerIp,
          payload: new Uint8Array(buffer),
          status: "PRINTED",
          attemptedAt: new Date(),
        },
      });
      return { printed: true, queued: false, printJobId: job.id };
    } catch (err) {
      const job = await prisma.printJob.create({
        data: {
          tabId,
          printerIp: this.printerIp,
          payload: new Uint8Array(buffer),
          status: "FAILED",
          error: (err as Error).message,
          attemptedAt: new Date(),
        },
      });
      return { printed: false, queued: true, printJobId: job.id };
    }
  }

  /** Retries every queued (FAILED) print job for this printer's IP, in order. */
  async retryQueue(): Promise<{ retried: number; succeeded: number }> {
    const pending = await prisma.printJob.findMany({
      where: { printerIp: this.printerIp, status: "FAILED" },
      orderBy: { createdAt: "asc" },
    });

    let succeeded = 0;
    for (const job of pending) {
      try {
        await sendBufferToPrinter(this.printerIp, Buffer.from(job.payload), this.options);
        await prisma.printJob.update({
          where: { id: job.id },
          data: { status: "PRINTED", attemptedAt: new Date(), error: null },
        });
        succeeded++;
      } catch (err) {
        await prisma.printJob.update({
          where: { id: job.id },
          data: { attemptedAt: new Date(), error: (err as Error).message },
        });
      }
    }
    return { retried: pending.length, succeeded };
  }

  /**
   * Starts a periodic sweep of retryQueue() so a receipt that failed while
   * the printer was offline gets flushed automatically once it's reachable
   * again, instead of sitting until someone notices. Same
   * start()/stop()-wrapping-setInterval, self-error-swallowing shape as
   * SignatureRetentionService — a scheduled retry must never throw out of
   * the interval callback or block core POS operation. A no-op if already
   * started.
   */
  start(): void {
    if (this.timer) return;
    const intervalMs = this.options.retryIntervalMs ?? DEFAULT_RETRY_INTERVAL_MS;
    this.timer = setInterval(() => {
      this.retryQueue().catch((err) => {
        console.error("[PrinterService] Scheduled retry failed:", err);
      });
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
