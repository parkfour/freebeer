// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { createApp } from "../../src/app.js";
import { PrinterService } from "../../src/printing/PrinterService.js";
import { setPrinterService, resetPrinterService } from "../../src/printing/index.js";
import { usePaymentSettings } from "../../src/payments/index.js";
import type { PaymentSettings } from "@prisma/client";
import type { PrinterSocketConnector } from "../../src/printing/PrinterSocketClient.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();
const app = createApp();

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

const tapNumber = 500000 + Math.floor(Math.random() * 400000);
let pintVariantId: string;
const staffPassword = "cash-checkout-test-password";
let managerUsername: string;

beforeAll(async () => {
  // Self-heal a leftover OPEN session from a previous failed run — see
  // the identical comment in adminReports.test.ts. This shared till is a
  // real persistent singleton row in the test database.
  await prisma.cashDrawerSession.updateMany({ where: { status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });

  setPrinterService(new PrinterService("192.168.1.90", { connect: alwaysSucceedsConnector() }));

  const tap = await prisma.tap.create({
    data: { tapNumber, beerName: "Cash Test Beer", style: "Test Style", abv: 5.5, kegCapacityOz: 1984, remainingOz: 1984, active: true },
  });
  const item = await prisma.item.create({ data: { name: "Cash Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  const pint = await prisma.itemVariant.create({
    data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
  });
  pintVariantId = pint.id;

  const passwordHash = await hashPassword(staffPassword);
  const category = await prisma.privilegeCategory.create({ data: { name: `Cash Checkout Test ${randomUUID()}` } });
  for (const key of [PRIVILEGE_KEYS.MANAGE_CASH_DRAWER, PRIVILEGE_KEYS.REFUND]) {
    const privilege = await prisma.privilege.upsert({ where: { key }, update: {}, create: { key, description: "test" } });
    await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  }
  managerUsername = `cash-checkout-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
});

afterAll(async () => {
  resetPrinterService();
  await prisma.$disconnect();
});

let sessionId: string | null = null;

beforeEach(async () => {
  const res = await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 100 }).expect(201);
  sessionId = res.body.id;
});

afterEach(async () => {
  if (sessionId) {
    await request(app).patch(`/api/cash-drawer/sessions/${sessionId}/close`).send({ countedAmount: 0 });
    sessionId = null;
  }
});

function idemKey(): string {
  return randomUUID();
}

async function openTabWithOnePint() {
  const tabRes = await request(app).post("/api/tabs").send({ tabName: "Cash Checkout Test Tab" }).expect(201);
  await request(app)
    .post(`/api/tabs/${tabRes.body.id}/order-items`)
    .send({ variantIds: [pintVariantId] })
    .expect(201);
  return tabRes.body.id as string;
}

describe("POST /api/tabs/:id/cash-checkout", () => {
  it("captures instantly, marks the tab PAID, computes change, and links a SALE CashDrawerEvent to the transaction", async () => {
    const tabId = await openTabWithOnePint();

    // subtotal 7.00 + tax 0.56 = 7.56; tendered 10 with $0 tip -> change 2.44
    const res = await request(app)
      .post(`/api/tabs/${tabId}/cash-checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ amountTendered: 10, staffName: "Alex" })
      .expect(200);

    expect(res.body.tab.status).toBe("PAID");
    expect(res.body.transaction.providerId).toBe("CASH");
    expect(res.body.transaction.state).toBe("CAPTURED");
    expect(res.body.changeDue).toBeCloseTo(2.44, 2);

    const event = await prisma.cashDrawerEvent.findFirst({ where: { paymentTransactionId: res.body.transaction.id } });
    expect(event).not.toBeNull();
    expect(event!.type).toBe("SALE");
    expect(event!.sessionId).toBe(sessionId);
    expect(Number(event!.amount)).toBeCloseTo(7.56, 2);
    expect(event!.staffName).toBe("Alex");
  });

  it("marks cash as practice only while no card processor is connected", async () => {
    const practiceTab = await openTabWithOnePint();
    const practice = await request(app)
      .post(`/api/tabs/${practiceTab}/cash-checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ amountTendered: 10 })
      .expect(200);
    expect(practice.body.transaction.practice).toBe(true);

    usePaymentSettings({ provider: "STRIPE_TERMINAL", guestProvider: "MOCK" } as PaymentSettings);
    try {
      const liveTab = await openTabWithOnePint();
      const live = await request(app)
        .post(`/api/tabs/${liveTab}/cash-checkout`)
        .set("Idempotency-Key", idemKey())
        .send({ amountTendered: 10 })
        .expect(200);
      expect(live.body.transaction.practice).toBe(false);
    } finally {
      usePaymentSettings(null);
    }
  });

  it("rejects tendering less than the amount due", async () => {
    const tabId = await openTabWithOnePint();
    const res = await request(app)
      .post(`/api/tabs/${tabId}/cash-checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ amountTendered: 1 })
      .expect(400);
    expect(res.body.error).toMatch(/less than/);
  });

  it("rejects when no cash drawer session is open", async () => {
    await request(app).patch(`/api/cash-drawer/sessions/${sessionId}/close`).send({ countedAmount: 0 }).expect(200);
    sessionId = null;

    const tabId = await openTabWithOnePint();
    const res = await request(app)
      .post(`/api/tabs/${tabId}/cash-checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ amountTendered: 10 })
      .expect(409);
    expect(res.body.error).toMatch(/No cash drawer session/);
  });

  it("is idempotent: retrying the same Idempotency-Key does not double-charge or double-record the till event", async () => {
    const tabId = await openTabWithOnePint();
    const key = idemKey();

    const first = await request(app).post(`/api/tabs/${tabId}/cash-checkout`).set("Idempotency-Key", key).send({ amountTendered: 10 }).expect(200);
    const second = await request(app).post(`/api/tabs/${tabId}/cash-checkout`).set("Idempotency-Key", key).send({ amountTendered: 10 }).expect(200);

    expect(second.body.transaction.id).toBe(first.body.transaction.id);
    const events = await prisma.cashDrawerEvent.findMany({ where: { paymentTransactionId: first.body.transaction.id } });
    expect(events).toHaveLength(1);
  });

  it("requires an Idempotency-Key header", async () => {
    const tabId = await openTabWithOnePint();
    await request(app).post(`/api/tabs/${tabId}/cash-checkout`).send({ amountTendered: 10 }).expect(400);
  });
});

describe("POST /api/tabs/:tabId/transactions/:transactionId/refund on a CASH transaction", () => {
  it("refunds through the cash path (not the card adapter), records a REFUND event, and is privileged the same as a card refund", async () => {
    const tabId = await openTabWithOnePint();
    const checkout = await request(app)
      .post(`/api/tabs/${tabId}/cash-checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ amountTendered: 7.56 })
      .expect(200);
    const transactionId = checkout.body.transaction.id as string;

    const res = await request(app)
      .post(`/api/tabs/${tabId}/transactions/${transactionId}/refund`)
      .set("Idempotency-Key", idemKey())
      .send({ staffUsername: managerUsername, staffPassword })
      .expect(200);

    expect(res.body.state).toBe("REFUNDED");

    const events = await prisma.cashDrawerEvent.findMany({ where: { paymentTransactionId: transactionId }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.type)).toEqual(["SALE", "REFUND"]);
  });

  it("rejects a cash refund with no privileged credentials, same as a card refund", async () => {
    const tabId = await openTabWithOnePint();
    const checkout = await request(app)
      .post(`/api/tabs/${tabId}/cash-checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ amountTendered: 7.56 })
      .expect(200);

    await request(app)
      .post(`/api/tabs/${tabId}/transactions/${checkout.body.transaction.id}/refund`)
      .set("Idempotency-Key", idemKey())
      .send({})
      .expect(401);
  });
});
