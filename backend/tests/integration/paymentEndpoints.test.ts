// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { getPaymentRegistry, resetPaymentRegistry, type MockAdapter } from "../../src/payments/index.js";
import { PrinterService } from "../../src/printing/PrinterService.js";
import { setPrinterService, resetPrinterService } from "../../src/printing/index.js";
import type { PrinterSocketConnector } from "../../src/printing/PrinterSocketClient.js";
import { EventEmitter } from "node:events";

const prisma = new PrismaClient();
const app = createApp();

// Printer stub: always "succeeds" without touching the network, so these
// payment tests aren't coupled to printer availability.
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

let mockAdapter: MockAdapter;

// Randomized so this doesn't collide with any other file's fixture taps
// (or a prior run's leftovers) against the persistent test-database
// container — and, critically, this file creates its own fixture rather
// than depending on tapNumber:1 existing from a prior seed run: a fresh
// CI database is migrated but never seeded, so relying on seed data here
// would (and did) fail there while happening to pass locally by accident.
const tapNumber = 95000 + Math.floor(Math.random() * 400000);
let pintVariantId: string;
let zeroRateFoodVariantId: string;
let canBottleVariantId: string;

describe("Milestone: payment REST endpoints", () => {
  beforeAll(async () => {
    setPrinterService(new PrinterService("192.168.1.90", { connect: alwaysSucceedsConnector() }));

    const tap = await prisma.tap.create({
      data: {
        tapNumber,
        beerName: "Payment Test Beer",
        style: "Test Style",
        abv: 5.5,
        kegCapacityOz: 1984,
        remainingOz: 1984,
        active: true,
      },
    });
    const item = await prisma.item.create({
      data: { name: "Payment Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
    });
    const pint = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
    });
    pintVariantId = pint.id;

    // A second item in its OWN tax category, taxed at a different rate
    // than the pint's default (Standard, 8%) — for the per-category tax
    // tests below.
    const zeroRateCategory = await prisma.taxCategory.create({ data: { name: `Zero Rate ${randomUUID()}` } });
    const foodItem = await prisma.item.create({
      data: { name: "Payment Test Food", category: "FOOD", taxCategoryId: zeroRateCategory.id, active: true },
    });
    const foodVariant = await prisma.itemVariant.create({
      data: { itemId: foodItem.id, name: "Regular", price: "5.00", volumeOz: null },
    });
    zeroRateFoodVariantId = foodVariant.id;

    // A CAN_BOTTLE item, deliberately in the SAME zero-rate tax category
    // as foodVariant — isolates the deposit tests below from tax math
    // entirely, since only the pint contributes any tax in these fixtures.
    const canBottleItem = await prisma.item.create({
      data: { name: "Payment Test Can", category: "CAN_BOTTLE", taxCategoryId: zeroRateCategory.id, active: true },
    });
    const canBottleVariant = await prisma.itemVariant.create({
      data: { itemId: canBottleItem.id, name: "12oz Can", price: "6.00", volumeOz: 12 },
    });
    canBottleVariantId = canBottleVariant.id;
  });

  afterAll(async () => {
    resetPrinterService();
    resetPaymentRegistry();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    // Fresh registry (and thus a fresh MockAdapter, with its own
    // idempotency caches and scripted-outcome state) per test — mirrors
    // the old per-test MockPaymentTerminal instance. The route layer
    // defaults to PAYMENT_PROVIDER=MOCK, so it resolves to this same
    // registry-cached instance.
    resetPaymentRegistry();
    mockAdapter = (await getPaymentRegistry().load("MOCK", {})) as MockAdapter;
  });

  function idemKey(): string {
    return randomUUID();
  }

  async function openTabWithOnePint() {
    const tabRes = await request(app).post("/api/tabs").send({ tabName: "Payment Test Tab" }).expect(201);
    await request(app)
      .post(`/api/tabs/${tabRes.body.id}/order-items`)
      .send({ variantIds: [pintVariantId] })
      .expect(201);
    return tabRes.body.id as string;
  }

  it("pre-authorizes a tab and stores a tokenized payment reference (never a raw card number)", async () => {
    const tabId = await openTabWithOnePint();

    const res = await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 10 })
      .expect(200);

    expect(res.body.state).toBe("AUTHORIZED");
    expect(res.body.providerTransactionId).toMatch(/^mock_pi_/);
    expect(JSON.stringify(res.body)).not.toMatch(/\d{13,19}/); // no raw PAN-shaped digit run

    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
    expect(tab.cardLastFour).toMatch(/^\d{4}$/);
  });

  it("rejects a negative or missing preauth amount", async () => {
    const tabId = await openTabWithOnePint();
    await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: -5 })
      .expect(400);
    await request(app).post(`/api/tabs/${tabId}/preauth`).set("Idempotency-Key", idemKey()).send({}).expect(400);
  });

  it("accepts a $0 preauth (CARD_FOR_ID mode: capture cardLastFour with no real hold)", async () => {
    const tabId = await openTabWithOnePint();
    const res = await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 0 })
      .expect(200);
    expect(res.body.state).toBe("AUTHORIZED");

    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
    expect(tab.cardLastFour).toMatch(/^\d{4}$/);
  });

  it("requires an Idempotency-Key header", async () => {
    const tabId = await openTabWithOnePint();
    await request(app).post(`/api/tabs/${tabId}/preauth`).send({ amount: 10 }).expect(400);
  });

  it("returns 402 and stores nothing when the terminal declines the pre-auth", async () => {
    const tabId = await openTabWithOnePint();
    mockAdapter.scriptNextPreAuth("decline");

    const res = await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 10 })
      .expect(402);
    expect(res.body.declineReason).toBeTruthy();

    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
    expect(tab.cardLastFour).toBeNull();
  });

  it("completes the full lifecycle: preauth -> checkout captures payment, marks PAID, and prints a receipt", async () => {
    const tabId = await openTabWithOnePint();
    await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 10 })
      .expect(200);

    const res = await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ tip: 2 })
      .expect(200);

    expect(res.body.tab.status).toBe("PAID");
    expect(res.body.chargeId).toMatch(/^mock_pi_/);
    expect(res.body.tip).toBe(2);
    expect(res.body.print.printed).toBe(true);

    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
    expect(tab.status).toBe("PAID");
    expect(tab.closedAt).not.toBeNull();

    const printJob = await prisma.printJob.findFirstOrThrow({ where: { tabId }, orderBy: { createdAt: "desc" } });
    expect(printJob.status).toBe("PRINTED");
  });

  it("captures the tab's real order total (+ tip) at checkout, not the pre-authorized hold amount", async () => {
    // Pre-authorizes for a much larger amount than the tab's actual
    // total (7.00 + 8% tax = 7.56) — simulating a hold placed for an
    // estimated amount rather than the tab's exact then-current total
    // (see checkoutTab's doc comment: this used to silently capture
    // the hold amount instead of what was actually ordered).
    const tabId = await openTabWithOnePint();
    await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 50 })
      .expect(200);

    await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ tip: 2 })
      .expect(200);

    const captured = await prisma.paymentTransaction.findFirstOrThrow({
      where: { tabId, state: "CAPTURED" },
      orderBy: { createdAt: "desc" },
    });
    const raw = captured.gatewayResponseRaw as { amountToCapture?: number };
    expect(raw.amountToCapture).toBeCloseTo(7.56 + 2, 2); // NOT 50 + 2
  });

  it("rejects checkout with 409 when there is no pre-auth on file", async () => {
    const tabId = await openTabWithOnePint();
    await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ tip: 0 })
      .expect(409);
  });

  it("prevents a double-charge: a second checkout call against an already-PAID tab replays the same capture instead of charging again", async () => {
    const tabId = await openTabWithOnePint();
    await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 10 })
      .expect(200);
    const first = await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", idemKey())
      .send({})
      .expect(200);

    // A second checkout call — even with its own fresh idempotency key, as
    // a client retrying after losing the first response would send — finds
    // the tab's transaction already CAPTURED and returns that same result
    // rather than charging the card again.
    const second = await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", idemKey())
      .send({})
      .expect(200);

    expect(second.body.chargeId).toBe(first.body.chargeId);
    expect(mockAdapter.distinctCaptureCount).toBe(1);
  });

  it("retrying checkout with the SAME idempotency key after a mid-flight crash does not double-charge", async () => {
    const tabId = await openTabWithOnePint();
    await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 10 })
      .expect(200);

    const checkoutKey = idemKey();
    const first = await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", checkoutKey)
      .send({ tip: 1 })
      .expect(200);

    // A retry with the identical key (as a client would send after a
    // timeout, unsure whether the first attempt landed) replays the same
    // outcome instead of capturing again.
    const retry = await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", checkoutKey)
      .send({ tip: 1 })
      .expect(200);

    expect(retry.body.chargeId).toBe(first.body.chargeId);
    expect(mockAdapter.distinctCaptureCount).toBe(1);
  });

  it("falls back to the Postgres print queue when checkout succeeds but the printer is offline", async () => {
    const offlineConnector: PrinterSocketConnector = () => {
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
    setPrinterService(new PrinterService("192.168.1.199", { connect: offlineConnector }));

    const tabId = await openTabWithOnePint();
    await request(app)
      .post(`/api/tabs/${tabId}/preauth`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 10 })
      .expect(200);
    const res = await request(app)
      .post(`/api/tabs/${tabId}/checkout`)
      .set("Idempotency-Key", idemKey())
      .send({})
      .expect(200);

    // Checkout still succeeds — payment capture is independent of printing.
    expect(res.body.tab.status).toBe("PAID");
    expect(res.body.print.printed).toBe(false);
    expect(res.body.print.queued).toBe(true);

    const printJob = await prisma.printJob.findUniqueOrThrow({ where: { id: res.body.print.printJobId } });
    expect(printJob.status).toBe("FAILED");

    // Restore the succeeding printer stub for subsequent tests in this file.
    setPrinterService(new PrinterService("192.168.1.90", { connect: alwaysSucceedsConnector() }));
  });

  describe("POST /api/tabs/:id/split-checkout", () => {
    it("splits the total across shareCount cards, balancing to the exact cent, and marks the tab PAID", async () => {
      const tabId = await openTabWithOnePint();

      const res = await request(app)
        .post(`/api/tabs/${tabId}/split-checkout`)
        .set("Idempotency-Key", idemKey())
        .send({ amount: 10, shareCount: 3 })
        .expect(200);

      expect(res.body.transactions).toHaveLength(3);
      expect(res.body.transactions.every((t: any) => t.state === "CAPTURED")).toBe(true);
      const summedCents = res.body.transactions.reduce((sum: number, t: any) => sum + Math.round(Number(t.amount) * 100), 0);
      expect(summedCents).toBe(1000);
      expect(res.body.tab.status).toBe("PAID");
    });

    it("leaves the tab OPEN when one share declines, without blocking the others", async () => {
      const tabId = await openTabWithOnePint();
      mockAdapter.scriptNextPreAuth("decline");

      const res = await request(app)
        .post(`/api/tabs/${tabId}/split-checkout`)
        .set("Idempotency-Key", idemKey())
        .send({ amount: 9, shareCount: 3 })
        .expect(200);

      expect(res.body.transactions[0].state).toBe("FAILED");
      expect(res.body.transactions.slice(1).every((t: any) => t.state === "CAPTURED")).toBe(true);
      expect(res.body.tab.status).toBe("OPEN");
    });

    it("rejects a non-positive shareCount", async () => {
      const tabId = await openTabWithOnePint();
      await request(app)
        .post(`/api/tabs/${tabId}/split-checkout`)
        .set("Idempotency-Key", idemKey())
        .send({ amount: 10, shareCount: 0 })
        .expect(400);
    });

    it("requires an Idempotency-Key header", async () => {
      const tabId = await openTabWithOnePint();
      await request(app).post(`/api/tabs/${tabId}/split-checkout`).send({ amount: 10, shareCount: 2 }).expect(400);
    });

    it("returns 404 for a nonexistent tab", async () => {
      await request(app)
        .post("/api/tabs/00000000-0000-0000-0000-000000000000/split-checkout")
        .set("Idempotency-Key", idemKey())
        .send({ amount: 10, shareCount: 2 })
        .expect(404);
    });
  });

  describe("per-category tax at checkout", () => {
    it("sums tax across items at different rates in the same tab, and stores the real amount on the transaction", async () => {
      const tabRes = await request(app).post("/api/tabs").send({ tabName: "Mixed Tax Test Tab" }).expect(201);
      const tabId = tabRes.body.id as string;
      await request(app)
        .post(`/api/tabs/${tabId}/order-items`)
        .send({ variantIds: [pintVariantId, zeroRateFoodVariantId] })
        .expect(201);

      // Pint $7.00 @ 8% = $0.56; food $5.00 @ 0% = $0.00 -> tax $0.56,
      // NOT $0.96 (a flat 8% on the full $12.00 subtotal, which is what
      // this would wrongly compute before per-category tax existed).
      await request(app).post(`/api/tabs/${tabId}/preauth`).set("Idempotency-Key", idemKey()).send({ amount: 20 }).expect(200);
      const res = await request(app)
        .post(`/api/tabs/${tabId}/checkout`)
        .set("Idempotency-Key", idemKey())
        .send({ tip: 0 })
        .expect(200);

      const captured = await prisma.paymentTransaction.findFirstOrThrow({
        where: { tabId, state: "CAPTURED" },
        orderBy: { createdAt: "desc" },
      });
      expect(Number(captured.taxAmount)).toBeCloseTo(0.56, 5);
      // Matches the existing "captures the real order total, not the
      // preauth hold" test's convention — gatewayResponseRaw.amountToCapture
      // is the real captured figure; the `amount` column stays whatever
      // it was set to at preauth time (a separate, pre-existing quirk
      // not under test here).
      const raw = captured.gatewayResponseRaw as { amountToCapture?: number };
      expect(raw.amountToCapture).toBeCloseTo(12.56, 5); // subtotal 12.00 + real tax 0.56
      expect(res.body.tab.status).toBe("PAID");
    });
  });

  describe("bottle/can deposits at checkout", () => {
    afterEach(async () => {
      // This is the venue-wide singleton row — reset it so a later test
      // file sharing the same persistent test DB doesn't inherit
      // deposits left enabled by this one (the exact test-isolation trap
      // found and fixed for AWAITING_TIP tabs last cycle).
      await prisma.venueFeatureFlags.upsert({
        where: { id: "global" },
        update: { bottleDepositEnabled: false },
        create: { id: "global", bottleDepositEnabled: false },
      });
    });

    it("charges the flat per-container deposit only on CAN_BOTTLE items, never taxed, and stores it on the transaction", async () => {
      await prisma.venueFeatureFlags.upsert({
        where: { id: "global" },
        update: { bottleDepositEnabled: true, bottleDepositAmount: "0.10" },
        create: { id: "global", bottleDepositEnabled: true, bottleDepositAmount: "0.10" },
      });

      const tabRes = await request(app).post("/api/tabs").send({ tabName: "Deposit Test Tab" }).expect(201);
      const tabId = tabRes.body.id as string;
      await request(app)
        .post(`/api/tabs/${tabId}/order-items`)
        .send({ variantIds: [pintVariantId, canBottleVariantId] })
        .expect(201);

      await request(app).post(`/api/tabs/${tabId}/preauth`).set("Idempotency-Key", idemKey()).send({ amount: 20 }).expect(200);
      await request(app)
        .post(`/api/tabs/${tabId}/checkout`)
        .set("Idempotency-Key", idemKey())
        .send({ tip: 0 })
        .expect(200);

      const captured = await prisma.paymentTransaction.findFirstOrThrow({
        where: { tabId, state: "CAPTURED" },
        orderBy: { createdAt: "desc" },
      });
      expect(Number(captured.depositAmount)).toBeCloseTo(0.1, 5);
      // The can is in the zero-rate tax category (see canBottleVariantId's
      // fixture comment) — only the pint's 8% applies, and the deposit
      // itself is never fed into tax at all.
      expect(Number(captured.taxAmount)).toBeCloseTo(0.56, 5);
      // subtotal 7.00 (pint) + 6.00 (can) + tax 0.56 + deposit 0.10
      const raw = captured.gatewayResponseRaw as { amountToCapture?: number };
      expect(raw.amountToCapture).toBeCloseTo(13.66, 5);
    });

    it("charges no deposit at all when the venue has bottle deposits disabled — the default", async () => {
      const tabRes = await request(app).post("/api/tabs").send({ tabName: "No Deposit Test Tab" }).expect(201);
      const tabId = tabRes.body.id as string;
      await request(app)
        .post(`/api/tabs/${tabId}/order-items`)
        .send({ variantIds: [canBottleVariantId] })
        .expect(201);

      await request(app).post(`/api/tabs/${tabId}/preauth`).set("Idempotency-Key", idemKey()).send({ amount: 20 }).expect(200);
      await request(app)
        .post(`/api/tabs/${tabId}/checkout`)
        .set("Idempotency-Key", idemKey())
        .send({ tip: 0 })
        .expect(200);

      const captured = await prisma.paymentTransaction.findFirstOrThrow({
        where: { tabId, state: "CAPTURED" },
        orderBy: { createdAt: "desc" },
      });
      expect(captured.depositAmount).toBeNull();
    });
  });
});
