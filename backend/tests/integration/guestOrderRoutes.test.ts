// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { startTabRateLimitStore } from "../../src/routes/guest.js";
import { getPaymentRegistry, resetPaymentRegistry, type WebWalletAdapter } from "../../src/payments/index.js";

const prisma = new PrismaClient();
const app = createApp();

let tapId: string;
let pintVariantId: string;
let merchVariantId: string;

// Randomized bases to avoid unique tap_number/table_number collisions with
// leftover fixtures from prior runs against the persistent test-database
// container (this file creates its own fixtures rather than depending on
// seed data or run order).
let tapNumberCounter = 90000 + Math.floor(Math.random() * 900000);
let tableNumberCounter = 500000 + Math.floor(Math.random() * 400000);

/**
 * Creates a Table row (the guest API is keyed by its opaque qrToken, not
 * the raw table number — see the Table model's doc comment) and returns
 * the token to use in guest route URLs.
 */
async function newTableToken(): Promise<{ token: string; tableNumber: number }> {
  const tableNumber = tableNumberCounter++;
  const table = await prisma.table.create({
    data: { tableNumber, qrToken: randomUUID() },
  });
  return { token: table.qrToken, tableNumber: table.tableNumber };
}

async function createFixtureTap(remainingOz = 500) {
  const tapNumber = tapNumberCounter++;
  const tap = await prisma.tap.create({
    data: {
      tapNumber,
      beerName: `Guest Test Beer ${tapNumber}`,
      style: "Test Style",
      abv: 5.5,
      kegCapacityOz: 500,
      remainingOz,
      active: true,
    },
  });
  const item = await prisma.item.create({
    data: { name: `Guest Test Beer ${tapNumber}`, category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
  });
  const pint = await prisma.itemVariant.create({
    data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
  });
  const crowler = await prisma.itemVariant.create({
    data: { itemId: item.id, name: "32oz Crowler", price: "13.00", volumeOz: 32, associatedTapId: tap.id },
  });
  return { tap, pint, crowler };
}

describe("Milestone: guest order routes", () => {
  let webWallet: WebWalletAdapter;

  beforeAll(async () => {
    const merchItem = await prisma.item.create({
      data: { name: "Guest Test Merch", category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
    });
    const merch = await prisma.itemVariant.create({
      data: { itemId: merchItem.id, name: "Sticker", price: "3.00", volumeOz: null, associatedTapId: null },
    });
    merchVariantId = merch.id;

    const { tap, pint } = await createFixtureTap();
    tapId = tap.id;
    pintVariantId = pint.id;
  });

  afterAll(async () => {
    resetPaymentRegistry();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    resetPaymentRegistry();
    webWallet = (await getPaymentRegistry().load("WEB_WALLET", {})) as WebWalletAdapter;
    // This file starts many tabs across many tests — without resetting,
    // they'd accumulate against startTabRateLimit's real 10-minute window
    // and eventually trip a limit meant for abuse, not normal test volume.
    startTabRateLimitStore.resetAll();
  });

  describe("GET /api/guest/menu", () => {
    it("returns the live tap list and item menu", async () => {
      const res = await request(app).get("/api/guest/menu").expect(200);
      expect(Array.isArray(res.body.taps)).toBe(true);
      expect(Array.isArray(res.body.items)).toBe(true);
      expect(res.body.taps.some((t: any) => t.id === tapId)).toBe(true);
    });
  });

  describe("table -> tab linkage", () => {
    it("returns tab: null when a table has no open tab", async () => {
      const { token, tableNumber } = await newTableToken();
      const res = await request(app).get(`/api/guest/tables/${token}/tab`).expect(200);
      expect(res.body.tab).toBeNull();
      expect(res.body.tableNumber).toBe(tableNumber);
    });

    it("returns 404 for an unknown QR token", async () => {
      await request(app).get("/api/guest/tables/not-a-real-token/tab").expect(404);
    });

    it("starts a new tab linked to a table", async () => {
      const { token, tableNumber } = await newTableToken();
      const res = await request(app)
        .post(`/api/guest/tables/${token}/tab`)
        .send({ tabName: `Guest Table ${tableNumber}` })
        .expect(201);
      expect(res.body.tab.tableNumber).toBe(tableNumber);
      expect(res.body.tab.status).toBe("OPEN");

      const lookup = await request(app).get(`/api/guest/tables/${token}/tab`).expect(200);
      expect(lookup.body.tab.id).toBe(res.body.tab.id);
    });

    it("rejects starting a second tab at a table that already has one open", async () => {
      const { token } = await newTableToken();
      await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "First" }).expect(201);
      const res = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "Second" }).expect(409);
      expect(res.body.tab).toBeTruthy();
    });

    it("requires a tabName", async () => {
      const { token } = await newTableToken();
      await request(app).post(`/api/guest/tables/${token}/tab`).send({}).expect(400);
    });

    it("returns 404 starting a tab against an unknown QR token", async () => {
      await request(app).post("/api/guest/tables/not-a-real-token/tab").send({ tabName: "T" }).expect(404);
    });
  });

  describe("POST /api/guest/tabs/:id/order-requests", () => {
    it("submits pending guest order requests for a valid open tab", async () => {
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const tabId = tabRes.body.tab.id;

      const res = await request(app)
        .post(`/api/guest/tabs/${tabId}/order-requests`)
        .send({ variantIds: [pintVariantId, merchVariantId] })
        .expect(201);

      expect(res.body).toHaveLength(2);
      expect(res.body.every((r: any) => r.status === "PENDING")).toBe(true);

      const guestView = await request(app).get(`/api/guest/tabs/${tabId}`).expect(200);
      expect(guestView.body.tab.guestOrderRequests).toHaveLength(2);
      // Pending requests don't create OrderItems or deduct tap volume yet.
      expect(guestView.body.tab.orderItems).toHaveLength(0);
    });

    it("rejects submission with an empty or malformed variantIds array", async () => {
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      await request(app).post(`/api/guest/tabs/${tabRes.body.tab.id}/order-requests`).send({}).expect(400);
      await request(app)
        .post(`/api/guest/tabs/${tabRes.body.tab.id}/order-requests`)
        .send({ variantIds: [] })
        .expect(400);
    });

    it("returns 404 for a nonexistent tab", async () => {
      await request(app)
        .post("/api/guest/tabs/00000000-0000-0000-0000-000000000000/order-requests")
        .send({ variantIds: [pintVariantId] })
        .expect(404);
    });

    it("returns 409 when the tab is no longer open", async () => {
      const closed = await prisma.tab.create({ data: { tabName: "Closed", status: "PAID", tableNumber: 950000 + Math.floor(Math.random() * 40000) } });
      await request(app)
        .post(`/api/guest/tabs/${closed.id}/order-requests`)
        .send({ variantIds: [pintVariantId] })
        .expect(409);
    });

    it("returns 404 for an unknown variant id", async () => {
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      await request(app)
        .post(`/api/guest/tabs/${tabRes.body.tab.id}/order-requests`)
        .send({ variantIds: ["00000000-0000-0000-0000-000000000000"] })
        .expect(404);
    });

    it("deduplicates a retried submission that reuses the same clientRequestId (the offline queue's replay-after-lost-response case)", async () => {
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const tabId = tabRes.body.tab.id;
      const clientRequestId = "offline-queue-item-1";

      const first = await request(app)
        .post(`/api/guest/tabs/${tabId}/order-requests`)
        .send({ variantIds: [pintVariantId, merchVariantId], clientRequestId })
        .expect(201);

      // Simulates the client never seeing the first response (Wi-Fi drop)
      // and replaying the exact same queued action once back online.
      const retry = await request(app)
        .post(`/api/guest/tabs/${tabId}/order-requests`)
        .send({ variantIds: [pintVariantId, merchVariantId], clientRequestId })
        .expect(201);

      expect(retry.body.map((r: any) => r.id).sort()).toEqual(first.body.map((r: any) => r.id).sort());

      const guestView = await request(app).get(`/api/guest/tabs/${tabId}`).expect(200);
      expect(guestView.body.tab.guestOrderRequests).toHaveLength(2); // not 4
    });

    it("treats a different clientRequestId as a genuinely new batch, not a dedup match", async () => {
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const tabId = tabRes.body.tab.id;

      await request(app)
        .post(`/api/guest/tabs/${tabId}/order-requests`)
        .send({ variantIds: [pintVariantId], clientRequestId: "batch-1" })
        .expect(201);
      await request(app)
        .post(`/api/guest/tabs/${tabId}/order-requests`)
        .send({ variantIds: [pintVariantId], clientRequestId: "batch-2" })
        .expect(201);

      const guestView = await request(app).get(`/api/guest/tabs/${tabId}`).expect(200);
      expect(guestView.body.tab.guestOrderRequests).toHaveLength(2);
    });
  });

  describe("bartender rail: GET/PATCH /api/order-requests", () => {
    it("lists pending requests and fulfilling one creates the OrderItem and deducts tap volume", async () => {
      const { tap, pint } = await createFixtureTap(100);
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const tabId = tabRes.body.tab.id;
      const submitRes = await request(app)
        .post(`/api/guest/tabs/${tabId}/order-requests`)
        .send({ variantIds: [pint.id] })
        .expect(201);
      const requestId = submitRes.body[0].id;

      const pendingList = await request(app).get("/api/order-requests").expect(200);
      expect(pendingList.body.some((r: any) => r.id === requestId)).toBe(true);

      const fulfillRes = await request(app).patch(`/api/order-requests/${requestId}/fulfill`).expect(200);
      expect(fulfillRes.body.status).toBe("FULFILLED");
      expect(fulfillRes.body.orderItemId).toBeTruthy();

      const updatedTap = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
      expect(updatedTap.remainingOz).toBe(84); // 100 - 16oz pint

      const guestView = await request(app).get(`/api/guest/tabs/${tabId}`).expect(200);
      expect(guestView.body.tab.orderItems).toHaveLength(1);
      expect(guestView.body.tab.guestOrderRequests[0].status).toBe("FULFILLED");
      // The guest page computes the tax lines from these taxes; without them
      // the guest was shown a total without tax while being charged with tax.
      const fixtureTaxes = (await prisma.taxCategory.findUniqueOrThrow({ where: { id: "00000000-0000-0000-0000-000000000001" }, include: { taxes: true } })).taxes;
      expect(fixtureTaxes.length).toBeGreaterThan(0);
      expect(guestView.body.tab.orderItems[0].variant.item.taxCategory.taxes.map((t: { id: string }) => t.id).sort()).toEqual(fixtureTaxes.map((t) => t.id).sort());
    });

    it("rejecting a pending request leaves the tab and tap untouched", async () => {
      const { tap, pint } = await createFixtureTap(100);
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const submitRes = await request(app)
        .post(`/api/guest/tabs/${tabRes.body.tab.id}/order-requests`)
        .send({ variantIds: [pint.id] });
      const requestId = submitRes.body[0].id;

      const rejectRes = await request(app)
        .patch(`/api/order-requests/${requestId}/reject`)
        .send({ reason: "Line's cut off" })
        .expect(200);
      expect(rejectRes.body.status).toBe("REJECTED");

      const unchangedTap = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
      expect(unchangedTap.remainingOz).toBe(100);
    });

    it("returns 409 when fulfilling or rejecting a request that isn't PENDING anymore", async () => {
      const { pint } = await createFixtureTap(100);
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const submitRes = await request(app)
        .post(`/api/guest/tabs/${tabRes.body.tab.id}/order-requests`)
        .send({ variantIds: [pint.id] });
      const requestId = submitRes.body[0].id;

      await request(app).patch(`/api/order-requests/${requestId}/fulfill`).expect(200);
      await request(app).patch(`/api/order-requests/${requestId}/fulfill`).expect(409);
      await request(app).patch(`/api/order-requests/${requestId}/reject`).expect(409);
    });

    it("returns 409 (without deducting) when fulfilling would exceed remaining tap volume", async () => {
      const { tap, crowler } = await createFixtureTap(10); // not enough for a 32oz crowler
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const submitRes = await request(app)
        .post(`/api/guest/tabs/${tabRes.body.tab.id}/order-requests`)
        .send({ variantIds: [crowler.id] });
      const requestId = submitRes.body[0].id;

      await request(app).patch(`/api/order-requests/${requestId}/fulfill`).expect(409);

      const unchangedTap = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
      expect(unchangedTap.remainingOz).toBe(10);
      const request_ = await prisma.guestOrderRequest.findUniqueOrThrow({ where: { id: requestId } });
      expect(request_.status).toBe("PENDING"); // left for the bartender to retry or reject
    });

    // Things that change between a guest ordering and the bartender
    // tapping the card: each must refuse cleanly and leave the keg alone.
    async function pendingPintRequest() {
      const { tap, pint } = await createFixtureTap(100);
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "T" });
      const submitRes = await request(app).post(`/api/guest/tabs/${tabRes.body.tab.id}/order-requests`).send({ variantIds: [pint.id] }).expect(201);
      return { tap, pint, tabId: tabRes.body.tab.id as string, requestId: submitRes.body[0].id as string };
    }

    it("returns 409 when the tab was closed after the guest ordered", async () => {
      const { tap, tabId, requestId } = await pendingPintRequest();
      await prisma.tab.update({ where: { id: tabId }, data: { status: "PAID", closedAt: new Date() } });

      await request(app).patch(`/api/order-requests/${requestId}/fulfill`).expect(409);
      expect((await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } })).remainingOz).toBe(100);
    });

    it("returns 404 when the item was 86'd after the guest ordered", async () => {
      const { tap, pint, requestId } = await pendingPintRequest();
      await prisma.item.update({ where: { id: pint.itemId }, data: { active: false } });

      await request(app).patch(`/api/order-requests/${requestId}/fulfill`).expect(404);
      expect((await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } })).remainingOz).toBe(100);
    });

    it("returns 403 when that pour size was switched off after the guest ordered", async () => {
      const { tap, pint, requestId } = await pendingPintRequest();
      await prisma.itemVariant.update({ where: { id: pint.id }, data: { pourSizeType: "HALF_POUR" } });
      await prisma.venueFeatureFlags.updateMany({ data: { halfPoursEnabled: false } });
      try {
        await request(app).patch(`/api/order-requests/${requestId}/fulfill`).expect(403);
        expect((await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } })).remainingOz).toBe(100);
      } finally {
        await prisma.venueFeatureFlags.updateMany({ data: { halfPoursEnabled: true } });
      }
    });

    it("returns 404 for an unknown request id", async () => {
      await request(app).patch("/api/order-requests/00000000-0000-0000-0000-000000000000/fulfill").expect(404);
      await request(app).patch("/api/order-requests/00000000-0000-0000-0000-000000000000/reject").expect(404);
    });
  });

  describe("POST /api/guest/tabs/:id/checkout/start", () => {
    async function openTabWithFulfilledPint() {
      const { pint } = await createFixtureTap(100);
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "Checkout" });
      const tabId = tabRes.body.tab.id;
      const submitRes = await request(app)
        .post(`/api/guest/tabs/${tabId}/order-requests`)
        .send({ variantIds: [pint.id] });
      await request(app).patch(`/api/order-requests/${submitRes.body[0].id}/fulfill`).expect(200);
      return tabId;
    }

    it("checks out with an 18% tip via the digital wallet stub and marks the tab PAID", async () => {
      const tabId = await openTabWithFulfilledPint();

      const res = await request(app)
        .post(`/api/guest/tabs/${tabId}/checkout/start`)
        .set("Idempotency-Key", randomUUID())
        .send({ tipPercent: 18 })
        .expect(200);

      expect(res.body.mock).toBe(true);
      expect(res.body.tab.status).toBe("PAID");
      // Regression guard: this response replaces the guest frontend's
      // whole `tab` in its store, and orderItems is a required (not
      // optional) field on that type — GuestHeader reads it
      // unconditionally to compute the bill total. A bare tab fetch here
      // (orderItems: undefined) crashed the guest page in a live browser
      // test even though every mocked component test missed it.
      expect(Array.isArray(res.body.tab.orderItems)).toBe(true);
      expect(res.body.tab.orderItems.length).toBeGreaterThan(0);
      expect(res.body.chargeId).toMatch(/^wallet_tok_/);
      expect(res.body.subtotal).toBeCloseTo(7.0, 5);
      expect(res.body.tip).toBeCloseTo(7.0 * 0.18, 5);

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("PAID");
      expect(tab.cardLastFour).toMatch(/^\d{4}$/);
    });

    it("accepts a custom tip amount", async () => {
      const tabId = await openTabWithFulfilledPint();
      const res = await request(app)
        .post(`/api/guest/tabs/${tabId}/checkout/start`)
        .set("Idempotency-Key", randomUUID())
        .send({ tipAmount: 3.5 })
        .expect(200);
      expect(res.body.tip).toBe(3.5);
    });

    it("rejects an invalid tipPercent", async () => {
      const tabId = await openTabWithFulfilledPint();
      await request(app)
        .post(`/api/guest/tabs/${tabId}/checkout/start`)
        .set("Idempotency-Key", randomUUID())
        .send({ tipPercent: 99 })
        .expect(400);
    });

    it("rejects checkout with no tip specified at all", async () => {
      const tabId = await openTabWithFulfilledPint();
      await request(app)
        .post(`/api/guest/tabs/${tabId}/checkout/start`)
        .set("Idempotency-Key", randomUUID())
        .send({})
        .expect(400);
    });

    it("requires an Idempotency-Key header", async () => {
      const tabId = await openTabWithFulfilledPint();
      await request(app).post(`/api/guest/tabs/${tabId}/checkout/start`).send({ tipPercent: 20 }).expect(400);
    });

    it("returns 409 when the tab has no order items to charge", async () => {
      const { token } = await newTableToken();
      const tabRes = await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: "Empty" });
      await request(app)
        .post(`/api/guest/tabs/${tabRes.body.tab.id}/checkout/start`)
        .set("Idempotency-Key", randomUUID())
        .send({ tipPercent: 20 })
        .expect(409);
    });

    it("returns 402 and does not mark the tab PAID when the wallet declines", async () => {
      const tabId = await openTabWithFulfilledPint();
      webWallet.scriptNextPreAuth("decline");

      await request(app)
        .post(`/api/guest/tabs/${tabId}/checkout/start`)
        .set("Idempotency-Key", randomUUID())
        .send({ tipPercent: 20 })
        .expect(402);

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("OPEN");
      expect(tab.cardLastFour).toBeNull();
    });
  });
});
