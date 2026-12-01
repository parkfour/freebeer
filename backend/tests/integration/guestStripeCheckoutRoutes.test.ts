// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";

const prisma = new PrismaClient();
const app = createApp();

function stubStripeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  let i = 0;
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    return { status: r.status, json: async () => r.body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

async function createOpenTabWithPint(price = "7.00") {
  const item = await prisma.item.create({ data: { name: `Guest Stripe Route Beer ${randomUUID()}`, category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  const variant = await prisma.itemVariant.create({ data: { itemId: item.id, name: "16oz Pint", price, volumeOz: 16 } });
  const tab = await prisma.tab.create({ data: { tabName: "Guest Stripe Route Checkout", status: "OPEN", tableNumber: 950000 + Math.floor(Math.random() * 40000) } });
  await prisma.orderItem.create({ data: { tabId: tab.id, variantId: variant.id, price, volumeOzDeducted: 16 } });
  return tab.id;
}

describe("Guest checkout routes in Stripe mode (GUEST_PAYMENT_PROVIDER=STRIPE)", () => {
  beforeEach(() => {
    process.env.GUEST_PAYMENT_PROVIDER = "STRIPE";
    process.env.GUEST_PAYMENT_PROVIDER_CONFIG = JSON.stringify({ secretKey: "sk_test_route", publishableKey: "pk_test_route" });
  });

  afterEach(() => {
    delete process.env.GUEST_PAYMENT_PROVIDER;
    delete process.env.GUEST_PAYMENT_PROVIDER_CONFIG;
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("POST /checkout/start creates a PaymentIntent against the configured secret key and returns mock:false", async () => {
    const tabId = await createOpenTabWithPint("7.00");
    const calls = stubStripeFetch([{ status: 200, body: { id: "pi_route_1", client_secret: "pi_route_1_secret" } }]);

    const res = await request(app)
      .post(`/api/guest/tabs/${tabId}/checkout/start`)
      .set("Idempotency-Key", randomUUID())
      .send({ tipPercent: 18 })
      .expect(200);

    expect(res.body.mock).toBe(false);
    expect(res.body.clientSecret).toBe("pi_route_1_secret");
    expect(res.body.publishableKey).toBe("pk_test_route");
    expect(typeof res.body.transactionId).toBe("string");

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.stripe.com/v1/payment_intents");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test_route");
  });

  it("POST /checkout/finalize on a succeeded intent marks the tab PAID", async () => {
    const tabId = await createOpenTabWithPint("7.00");
    stubStripeFetch([{ status: 200, body: { id: "pi_route_2", client_secret: "pi_route_2_secret" } }]);
    const startRes = await request(app)
      .post(`/api/guest/tabs/${tabId}/checkout/start`)
      .set("Idempotency-Key", randomUUID())
      .send({ tipPercent: 18 })
      .expect(200);

    stubStripeFetch([{ status: 200, body: { id: "pi_route_2", status: "succeeded" } }]);
    const finalizeRes = await request(app)
      .post(`/api/guest/tabs/${tabId}/checkout/finalize`)
      .send({ transactionId: startRes.body.transactionId })
      .expect(200);

    expect(finalizeRes.body.tab.status).toBe("PAID");
    // Regression guard: found live via an actual browser checkout —
    // orderItems is a required field on the frontend's Tab type, and a
    // bare tab fetch here (orderItems: undefined) crashed the whole
    // guest page the moment this response replaced the store's tab.
    expect(Array.isArray(finalizeRes.body.tab.orderItems)).toBe(true);
    expect(finalizeRes.body.tab.orderItems.length).toBeGreaterThan(0);
    expect(finalizeRes.body.chargeId).toBe("pi_route_2");
  });

  it("POST /checkout/finalize returns 402 with a declineReason when Stripe reports the card was declined", async () => {
    const tabId = await createOpenTabWithPint("7.00");
    stubStripeFetch([{ status: 200, body: { id: "pi_route_3", client_secret: "pi_route_3_secret" } }]);
    const startRes = await request(app)
      .post(`/api/guest/tabs/${tabId}/checkout/start`)
      .set("Idempotency-Key", randomUUID())
      .send({ tipPercent: 18 })
      .expect(200);

    stubStripeFetch([
      { status: 200, body: { id: "pi_route_3", status: "requires_payment_method", last_payment_error: { message: "Card declined." } } },
    ]);
    const finalizeRes = await request(app)
      .post(`/api/guest/tabs/${tabId}/checkout/finalize`)
      .send({ transactionId: startRes.body.transactionId })
      .expect(402);

    expect(finalizeRes.body.declineReason).toBe("Card declined.");
  });

  it("POST /checkout/finalize returns 202 stillProcessing while Stripe hasn't resolved yet", async () => {
    const tabId = await createOpenTabWithPint("7.00");
    stubStripeFetch([{ status: 200, body: { id: "pi_route_4", client_secret: "pi_route_4_secret" } }]);
    const startRes = await request(app)
      .post(`/api/guest/tabs/${tabId}/checkout/start`)
      .set("Idempotency-Key", randomUUID())
      .send({ tipPercent: 18 })
      .expect(200);

    stubStripeFetch([{ status: 200, body: { id: "pi_route_4", status: "processing" } }]);
    const finalizeRes = await request(app)
      .post(`/api/guest/tabs/${tabId}/checkout/finalize`)
      .send({ transactionId: startRes.body.transactionId })
      .expect(202);

    expect(finalizeRes.body.stillProcessing).toBe(true);
  });

  it("POST /checkout/finalize requires a transactionId", async () => {
    const tabId = await createOpenTabWithPint("7.00");
    await request(app).post(`/api/guest/tabs/${tabId}/checkout/finalize`).send({}).expect(400);
  });
});
