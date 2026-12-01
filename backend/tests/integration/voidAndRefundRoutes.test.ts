// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { getPaymentRegistry, resetPaymentRegistry, type MockAdapter } from "../../src/payments/index.js";
import { PrinterService } from "../../src/printing/PrinterService.js";
import { setPrinterService, resetPrinterService } from "../../src/printing/index.js";
import type { PrinterSocketConnector } from "../../src/printing/PrinterSocketClient.js";
import { EventEmitter } from "node:events";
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

let mockAdapter: MockAdapter;

const tapNumber = 70000 + Math.floor(Math.random() * 20000);
let pintVariantId: string;

const staffPassword = "void-refund-test-password";
let voidUsername: string;
let refundUsername: string;
let lateTipUsername: string;
let unprivilegedUsername: string;

function idemKey(): string {
  return randomUUID();
}

async function openTabWithOnePint() {
  const tabRes = await request(app).post("/api/tabs").send({ tabName: "Void/Refund Test Tab" }).expect(201);
  await request(app)
    .post(`/api/tabs/${tabRes.body.id}/order-items`)
    .send({ variantIds: [pintVariantId] })
    .expect(201);
  return tabRes.body.id as string;
}

async function payTab(tabId: string, saveCardForLaterUse = false): Promise<string> {
  await request(app)
    .post(`/api/tabs/${tabId}/preauth`)
    .set("Idempotency-Key", idemKey())
    .send({ amount: 10, saveCardForLaterUse })
    .expect(200);
  await request(app)
    .post(`/api/tabs/${tabId}/checkout`)
    .set("Idempotency-Key", idemKey())
    .send({})
    .expect(200);
  const transaction = await prisma.paymentTransaction.findFirstOrThrow({
    where: { tabId, state: "CAPTURED" },
    orderBy: { createdAt: "desc" },
  });
  return transaction.id;
}

describe("Milestone B: privileged void and refund routes", () => {
  beforeAll(async () => {
    setPrinterService(new PrinterService("192.168.1.90", { connect: alwaysSucceedsConnector() }));

    const tap = await prisma.tap.create({
      data: {
        tapNumber,
        beerName: "Void/Refund Test Beer",
        style: "Test Style",
        abv: 5.5,
        kegCapacityOz: 500,
        remainingOz: 500,
        active: true,
      },
    });
    const item = await prisma.item.create({
      data: { name: "Void/Refund Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
    });
    const pint = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
    });
    pintVariantId = pint.id;

    const passwordHash = await hashPassword(staffPassword);

    async function categoryWith(key: string) {
      const privilege = await prisma.privilege.upsert({
        where: { key },
        update: {},
        create: { key, description: "test" },
      });
      const category = await prisma.privilegeCategory.create({ data: { name: `${key} Test ${randomUUID()}` } });
      await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
      return category;
    }

    const voidCategory = await categoryWith(PRIVILEGE_KEYS.VOID_TAB);
    voidUsername = `voider-${randomUUID()}`;
    const voidStaff = await prisma.staffUser.create({ data: { username: voidUsername, passwordHash } });
    await prisma.staffUserCategory.create({ data: { staffUserId: voidStaff.id, categoryId: voidCategory.id } });

    const refundCategory = await categoryWith(PRIVILEGE_KEYS.REFUND);
    refundUsername = `refunder-${randomUUID()}`;
    const refundStaff = await prisma.staffUser.create({ data: { username: refundUsername, passwordHash } });
    await prisma.staffUserCategory.create({ data: { staffUserId: refundStaff.id, categoryId: refundCategory.id } });

    const lateTipCategory = await categoryWith(PRIVILEGE_KEYS.CHARGE_LATE_TIP);
    lateTipUsername = `latetipper-${randomUUID()}`;
    const lateTipStaff = await prisma.staffUser.create({ data: { username: lateTipUsername, passwordHash } });
    await prisma.staffUserCategory.create({ data: { staffUserId: lateTipStaff.id, categoryId: lateTipCategory.id } });

    unprivilegedUsername = `unprivileged-${randomUUID()}`;
    await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
  });

  afterAll(async () => {
    resetPrinterService();
    resetPaymentRegistry();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    resetPaymentRegistry();
    mockAdapter = (await getPaymentRegistry().load("MOCK", {})) as MockAdapter;
  });

  describe("PATCH /api/tabs/:id/close (void)", () => {
    it("rejects with 401 when no staff credentials are provided", async () => {
      const tabId = await openTabWithOnePint();
      const res = await request(app).patch(`/api/tabs/${tabId}/close`).send({}).expect(401);
      expect(res.body.error).toMatch(/staffUsername/);

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("OPEN");
    });

    it("rejects with 403 when credentials are valid but lack VOID_TAB", async () => {
      const tabId = await openTabWithOnePint();
      const res = await request(app)
        .patch(`/api/tabs/${tabId}/close`)
        .send({ staffUsername: unprivilegedUsername, staffPassword })
        .expect(403);
      expect(res.body.error).toMatch(/VOID_TAB/);
    });

    it("closes the tab and leaves tap volume untouched when restoreVolume is omitted", async () => {
      const tapBefore = await prisma.tap.findUniqueOrThrow({ where: { tapNumber } });
      const tabId = await openTabWithOnePint();
      const tapAfterPour = await prisma.tap.findUniqueOrThrow({ where: { tapNumber } });
      expect(tapAfterPour.remainingOz).toBe(tapBefore.remainingOz - 16);

      const res = await request(app)
        .patch(`/api/tabs/${tabId}/close`)
        .send({ staffUsername: voidUsername, staffPassword })
        .expect(200);
      expect(res.body.status).toBe("CLOSED");
      // Regression: this response replaces the client's cached tab
      // wholesale (see useStore's updateTab), so it must carry the same
      // full shape as any other tab response — a bare row missing
      // orderItems previously crashed ActiveBillSidebar/TableTabView's
      // computeTotal(tab.orderItems) the moment staff voided the
      // currently-selected tab.
      expect(res.body.orderItems).toHaveLength(1);
      expect(res.body.orderItems[0].variant.item.taxCategory).toBeTruthy();
      expect(res.body.paymentTransactions).toEqual([]);

      const tapAfterVoid = await prisma.tap.findUniqueOrThrow({ where: { tapNumber } });
      expect(tapAfterVoid.remainingOz).toBe(tapAfterPour.remainingOz);

      // restore it for subsequent tests in this file
      await prisma.tap.update({ where: { tapNumber }, data: { remainingOz: tapBefore.remainingOz } });
    });

    it("restores the deducted tap volume when restoreVolume is true", async () => {
      const tapBefore = await prisma.tap.findUniqueOrThrow({ where: { tapNumber } });
      const tabId = await openTabWithOnePint();

      await request(app)
        .patch(`/api/tabs/${tabId}/close`)
        .send({ staffUsername: voidUsername, staffPassword, restoreVolume: true })
        .expect(200);

      const tapAfterVoid = await prisma.tap.findUniqueOrThrow({ where: { tapNumber } });
      expect(tapAfterVoid.remainingOz).toBe(tapBefore.remainingOz);
    });

    it("returns 404 for an unknown tab", async () => {
      await request(app)
        .patch("/api/tabs/00000000-0000-0000-0000-000000000000/close")
        .send({ staffUsername: voidUsername, staffPassword })
        .expect(404);
    });
  });

  describe("POST /api/tabs/:tabId/transactions/:transactionId/refund", () => {
    it("requires an Idempotency-Key header", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId);
      await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/refund`)
        .send({ staffUsername: refundUsername, staffPassword })
        .expect(400);
    });

    it("rejects with 401 when no staff credentials are provided", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId);
      await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/refund`)
        .set("Idempotency-Key", idemKey())
        .send({})
        .expect(401);
    });

    it("rejects with 403 when credentials are valid but lack REFUND", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId);
      const res = await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/refund`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: unprivilegedUsername, staffPassword })
        .expect(403);
      expect(res.body.error).toMatch(/REFUND/);
    });

    it("refunds a captured transaction given valid privileged credentials", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId);

      const res = await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/refund`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: refundUsername, staffPassword })
        .expect(200);

      expect(res.body.state).toBe("REFUNDED");
      expect(mockAdapter.distinctRefundCount).toBe(1);
    });

    it("rejects a non-positive explicit amount", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId);
      await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/refund`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: refundUsername, staffPassword, amount: 0 })
        .expect(400);
    });

    it("returns 404 for an unknown transaction", async () => {
      await request(app)
        .post(`/api/tabs/00000000-0000-0000-0000-000000000000/transactions/00000000-0000-0000-0000-000000000000/refund`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: refundUsername, staffPassword })
        .expect(404);
    });

    it("returns 409 for a transaction that was never captured", async () => {
      const tabId = await openTabWithOnePint();
      const preauthRes = await request(app)
        .post(`/api/tabs/${tabId}/preauth`)
        .set("Idempotency-Key", idemKey())
        .send({ amount: 10 })
        .expect(200);

      await request(app)
        .post(`/api/tabs/${tabId}/transactions/${preauthRes.body.id}/refund`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: refundUsername, staffPassword })
        .expect(409);
    });
  });

  describe("POST /api/tabs/:tabId/transactions/:transactionId/late-tip", () => {
    it("rejects with 401 when no staff credentials are provided", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId, true);
      await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/late-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ amount: 2 })
        .expect(401);
    });

    it("rejects with 403 when credentials are valid but lack CHARGE_LATE_TIP", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId, true);
      const res = await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/late-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: unprivilegedUsername, staffPassword, amount: 2 })
        .expect(403);
      expect(res.body.error).toMatch(/CHARGE_LATE_TIP/);
    });

    it("charges a saved card for a late tip given valid privileged credentials", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId, true);

      const res = await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/late-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: lateTipUsername, staffPassword, amount: 2 })
        .expect(200);

      expect(res.body.state).toBe("CAPTURED");
      expect(res.body.parentTransactionId).toBe(transactionId);
      expect(Number(res.body.tipAmount)).toBe(2);
      expect(mockAdapter.distinctSavedChargeCount).toBe(1);
    });

    it("returns 409 when the guest never consented to saving a card at checkout", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId); // no saveCardForLaterUse

      const res = await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/late-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: lateTipUsername, staffPassword, amount: 2 })
        .expect(409);
      expect(res.body.error).toMatch(/no saved card/i);
    });

    it("rejects a non-positive amount", async () => {
      const tabId = await openTabWithOnePint();
      const transactionId = await payTab(tabId, true);
      await request(app)
        .post(`/api/tabs/${tabId}/transactions/${transactionId}/late-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: lateTipUsername, staffPassword, amount: 0 })
        .expect(400);
    });

    it("returns 404 for an unknown transaction", async () => {
      await request(app)
        .post(`/api/tabs/00000000-0000-0000-0000-000000000000/transactions/00000000-0000-0000-0000-000000000000/late-tip`)
        .set("Idempotency-Key", idemKey())
        .send({ staffUsername: lateTipUsername, staffPassword, amount: 2 })
        .expect(404);
    });
  });
});
