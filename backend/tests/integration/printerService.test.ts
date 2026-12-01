// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { PrinterService } from "../../src/printing/PrinterService.js";
import type { PrinterSocketConnector } from "../../src/printing/PrinterSocketClient.js";
import type { ReceiptData } from "../../src/printing/escpos.js";
import { EventEmitter } from "node:events";

const prisma = new PrismaClient();

function successConnector(onWrite?: (buf: Buffer) => void): PrinterSocketConnector {
  return () => {
    const emitter = new EventEmitter();
    const socket = {
      write: (data: any, cb?: any) => {
        onWrite?.(Buffer.isBuffer(data) ? data : Buffer.from(data));
        queueMicrotask(() => cb?.());
        return true;
      },
      once: (event: string, cb: (...a: any[]) => void) => {
        emitter.once(event, cb);
        return socket as any;
      },
      end: () => socket as any,
      destroy: () => socket as any,
    };
    queueMicrotask(() => emitter.emit("connect"));
    return socket;
  };
}

function offlineConnector(): PrinterSocketConnector {
  return () => {
    const emitter = new EventEmitter();
    const socket = {
      write: () => true,
      once: (event: string, cb: (...a: any[]) => void) => {
        emitter.once(event, cb);
        return socket as any;
      },
      end: () => socket as any,
      destroy: () => socket as any,
    };
    queueMicrotask(() => emitter.emit("error", new Error("connect ECONNREFUSED")));
    return socket;
  };
}

const receipt: ReceiptData = {
  breweryName: "Freebeer Taproom",
  address: "123 Mash Ave, Beertown",
  orderNumber: "TEST-1",
  lineItems: [{ name: "16oz Pint", price: 7.0 }],
  subtotal: 7.0,
  tax: 0.56,
  tip: 1.0,
  total: 8.56,
};

describe("PrinterService", () => {
  let tabId: string;

  beforeAll(async () => {
    const tab = await prisma.tab.create({ data: { tabName: "Printer Test Tab", status: "OPEN" } });
    tabId = tab.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("sends the receipt to the printer and logs a PRINTED job on success", async () => {
    let sentBytes: Buffer | null = null;
    const service = new PrinterService("192.168.1.90", { connect: successConnector((b) => (sentBytes = b)) });

    const result = await service.printReceipt(tabId, receipt);

    expect(result.printed).toBe(true);
    expect(result.queued).toBe(false);
    expect(sentBytes).not.toBeNull();

    const job = await prisma.printJob.findUniqueOrThrow({ where: { id: result.printJobId } });
    expect(job.status).toBe("PRINTED");
    expect(job.printerIp).toBe("192.168.1.90");
    expect(job.tabId).toBe(tabId);
    expect(Buffer.from(job.payload).subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
  });

  it("falls back to the Postgres print queue and logs a FAILED job when the printer is offline", async () => {
    const service = new PrinterService("192.168.1.99", { connect: offlineConnector() });

    const result = await service.printReceipt(tabId, receipt);

    expect(result.printed).toBe(false);
    expect(result.queued).toBe(true);

    const job = await prisma.printJob.findUniqueOrThrow({ where: { id: result.printJobId } });
    expect(job.status).toBe("FAILED");
    expect(job.error).toMatch(/ECONNREFUSED/);
    expect(Buffer.from(job.payload).length).toBeGreaterThan(0);
  });

  it("retries queued jobs and marks them PRINTED once the printer comes back online", async () => {
    const offlineService = new PrinterService("192.168.1.150", { connect: offlineConnector() });
    const queued = await offlineService.printReceipt(tabId, receipt);
    expect(queued.queued).toBe(true);

    const onlineService = new PrinterService("192.168.1.150", { connect: successConnector() });
    const retryResult = await onlineService.retryQueue();

    expect(retryResult.retried).toBe(1);
    expect(retryResult.succeeded).toBe(1);

    const job = await prisma.printJob.findUniqueOrThrow({ where: { id: queued.printJobId } });
    expect(job.status).toBe("PRINTED");
  });

  describe("start/stop", () => {
    // Real short intervals + real waits, same reasoning as
    // SignatureRetentionService/BackupService's own start/stop tests —
    // deliberately not fake timers.
    it("retries the queue on the configured interval, and stop() halts further runs", async () => {
      const offlineService = new PrinterService("192.168.1.151", { connect: offlineConnector() });
      const queued = await offlineService.printReceipt(tabId, receipt);
      expect(queued.queued).toBe(true);

      let runs = 0;
      const service = new PrinterService("192.168.1.151", { connect: successConnector(), retryIntervalMs: 20 });
      const originalRetry = service.retryQueue.bind(service);
      service.retryQueue = async () => {
        runs++;
        return originalRetry();
      };

      service.start();
      expect(runs).toBe(0); // no immediate run on start()

      await new Promise((r) => setTimeout(r, 100));
      service.stop();
      const countAtStop = runs;
      expect(countAtStop).toBeGreaterThanOrEqual(2);

      const job = await prisma.printJob.findUniqueOrThrow({ where: { id: queued.printJobId } });
      expect(job.status).toBe("PRINTED"); // flushed by the scheduled sweep, not a manual retryQueue() call

      await new Promise((r) => setTimeout(r, 60));
      expect(runs).toBe(countAtStop); // no further runs after stop()
    });
  });
});
