// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { getPaymentRegistry, resetPaymentRegistry } from "../../src/payments/index.js";
import { PrinterService } from "../../src/printing/PrinterService.js";
import { setPrinterService, resetPrinterService } from "../../src/printing/index.js";
import type { PrinterSocketConnector } from "../../src/printing/PrinterSocketClient.js";
import { EventEmitter } from "node:events";

const prisma = new PrismaClient();
const app = createApp();

// Same "always succeeds without touching the network" stub paymentEndpoints.test.ts uses.
function alwaysSucceedsConnector(): PrinterSocketConnector {
  return () => {
    const emitter = new EventEmitter();
    const socket = {
      write: (_data: any, cb?: any) => {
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

const tapNumber = 495000 + Math.floor(Math.random() * 400000);
let pintVariantId: string;

// closeSession's PendingTipSettlementError gate checks ALL AWAITING_TIP
// tabs venue-wide (the cash-drawer session is a singleton, see
// cashDrawerSessionService.ts) — a test here that leaves a tab
// AWAITING_TIP would permanently break every other file's closeSession
// test for the rest of this suite run (fileParallelism is off, but rows
// persist across files in the same test DB). Tracked and cleared below.
const createdTabIds: string[] = [];

describe("Dual-receipt checkout (non-touch card tender)", () => {
  beforeAll(async () => {
    setPrinterService(new PrinterService("192.168.1.90", { connect: alwaysSucceedsConnector() }));

    const tap = await prisma.tap.create({
      data: {
        tapNumber,
        beerName: "Dual Receipt Test Beer",
        style: "Test Style",
        abv: 5.5,
        kegCapacityOz: 1984,
        remainingOz: 1984,
        active: true,
      },
    });
    const item = await prisma.item.create({ data: { name: "Dual Receipt Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
    const pint = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
    });
    pintVariantId = pint.id;
  });

  afterAll(async () => {
    // Clear any tab this file left AWAITING_TIP so it can never block a
    // later file's closeSession test (see note on createdTabIds above).
    await prisma.tab.updateMany({
      where: { id: { in: createdTabIds }, status: "AWAITING_TIP" },
      data: { status: "PAID", closedAt: new Date() },
    });
    resetPrinterService();
    resetPaymentRegistry();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    resetPaymentRegistry();
    await getPaymentRegistry().load("MOCK", {});
  });

  function idemKey(): string {
    return randomUUID();
  }

  async function openPreauthedTab() {
    const tabRes = await request(app).post("/api/tabs").send({ tabName: "Dual Receipt Test Tab" }).expect(201);
    const tabId = tabRes.body.id as string;
    createdTabIds.push(tabId);
    await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [pintVariantId] }).expect(201);
    await request(app).post(`/api/tabs/${tabId}/preauth`).set("Idempotency-Key", idemKey()).send({ amount: 7.56 }).expect(200);
    return tabId;
  }

  describe("POST /api/tabs/:id/dual-receipt-checkout", () => {
    it("prints a merchant and a customer copy, blank tip mode, and parks the tab as AWAITING_TIP without capturing", async () => {
      const tabId = await openPreauthedTab();

      const res = await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);
      expect(res.body.tab.status).toBe("AWAITING_TIP");
      expect(res.body.print).toHaveLength(2);
      expect(res.body.print.every((p: { printed: boolean }) => p.printed)).toBe(true);

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("AWAITING_TIP");

      const jobs = await prisma.printJob.findMany({ where: { tabId }, orderBy: { createdAt: "asc" } });
      expect(jobs).toHaveLength(2);
      const merchantText = Buffer.from(jobs[0].payload).toString("ascii");
      const customerText = Buffer.from(jobs[1].payload).toString("ascii");
      expect(merchantText).toContain("MERCHANT COPY");
      expect(merchantText).toMatch(/Tip.*_{4,}/);
      expect(customerText).toContain("CUSTOMER COPY");
      expect(customerText).toMatch(/SIGNATURE/i);

      const transaction = await prisma.paymentTransaction.findFirstOrThrow({ where: { tabId } });
      expect(transaction.state).toBe("AUTHORIZED");
    });

    it("is idempotent against a retry: a second call on an already-AWAITING_TIP tab does not reprint", async () => {
      const tabId = await openPreauthedTab();
      await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);

      const res = await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);
      expect(res.body.tab.status).toBe("AWAITING_TIP");

      const jobs = await prisma.printJob.findMany({ where: { tabId } });
      expect(jobs).toHaveLength(2);
    });

    it("rejects with 409 when the tab has no pre-authorized payment", async () => {
      const tabRes = await request(app).post("/api/tabs").send({ tabName: "No Preauth Tab" }).expect(201);
      await request(app)
        .post(`/api/tabs/${tabRes.body.id}/order-items`)
        .send({ variantIds: [pintVariantId] })
        .expect(201);

      await request(app).post(`/api/tabs/${tabRes.body.id}/dual-receipt-checkout`).send({}).expect(409);
    });

    it("404s for an unknown tab id", async () => {
      await request(app).post("/api/tabs/00000000-0000-0000-0000-000000000000/dual-receipt-checkout").send({}).expect(404);
    });
  });

  describe("POST /api/tabs/:id/settle-written-tip", () => {
    it("captures the preauth for order total + the written-in tip and marks the tab PAID", async () => {
      const tabId = await openPreauthedTab();
      await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);

      const res = await request(app)
        .post(`/api/tabs/${tabId}/settle-written-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ tipAmount: 2 })
        .expect(200);
      expect(res.body.tab.status).toBe("PAID");

      const transaction = await prisma.paymentTransaction.findFirstOrThrow({ where: { tabId }, orderBy: { createdAt: "desc" } });
      expect(transaction.state).toBe("CAPTURED");
      expect(Number(transaction.tipAmount)).toBe(2);
      expect(Number(transaction.amount) + Number(transaction.tipAmount)).toBeCloseTo(7.56 + 2, 2);

      // No receipt printed at settlement — the customer already left with their copy.
      const jobs = await prisma.printJob.findMany({ where: { tabId } });
      expect(jobs).toHaveLength(2); // just the two dual-receipt-checkout prints, nothing new
    });

    it("does not print a receipt at settlement time", async () => {
      const tabId = await openPreauthedTab();
      await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);
      const before = await prisma.printJob.count({ where: { tabId } });

      await request(app).post(`/api/tabs/${tabId}/settle-written-tip`).set("Idempotency-Key", idemKey()).send({ tipAmount: 0 }).expect(200);

      const after = await prisma.printJob.count({ where: { tabId } });
      expect(after).toBe(before);
    });

    it("rejects a negative tipAmount", async () => {
      const tabId = await openPreauthedTab();
      await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);
      await request(app)
        .post(`/api/tabs/${tabId}/settle-written-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ tipAmount: -1 })
        .expect(400);
    });

    it("requires an Idempotency-Key header", async () => {
      const tabId = await openPreauthedTab();
      await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);
      await request(app).post(`/api/tabs/${tabId}/settle-written-tip`).send({ tipAmount: 1 }).expect(400);
    });

    it("rejects with 409 when there is no pre-auth on file", async () => {
      const tabRes = await request(app).post("/api/tabs").send({ tabName: "No Preauth Settle Tab" }).expect(201);
      await request(app)
        .post(`/api/tabs/${tabRes.body.id}/settle-written-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ tipAmount: 1 })
        .expect(409);
    });
  });
});
