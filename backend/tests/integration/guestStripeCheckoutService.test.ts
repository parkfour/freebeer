// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { StripeRestClient } from "../../src/payments/stripeRest.js";
import {
  startGuestStripeCheckout,
  finalizeGuestStripeCheckout,
  StripeCheckoutSetupError,
  NothingToChargeError,
  TabNotFoundError,
  TabNotOpenError,
  TransactionNotFoundError,
} from "../../src/services/guestStripeCheckoutService.js";
import type { HttpClient } from "../../src/payments/adapters/GenericRESTAdapter.js";

const prisma = new PrismaClient();

function makeClient(responses: { status: number; body: unknown }[]) {
  const calls: any[] = [];
  let i = 0;
  const http: HttpClient = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    return { status: r.status, json: async () => r.body };
  };
  return { client: new StripeRestClient(http, "sk_test_guest"), calls };
}

async function createOpenTabWithPint(price = "7.00") {
  const item = await prisma.item.create({ data: { name: `Guest Stripe Beer ${randomUUID()}`, category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  const variant = await prisma.itemVariant.create({ data: { itemId: item.id, name: "16oz Pint", price, volumeOz: 16 } });
  const tab = await prisma.tab.create({ data: { tabName: "Guest Stripe Checkout", status: "OPEN" } });
  await prisma.orderItem.create({ data: { tabId: tab.id, variantId: variant.id, price, volumeOzDeducted: 16 } });
  return tab.id;
}

async function createEmptyOpenTab() {
  const tab = await prisma.tab.create({ data: { tabName: "Empty Guest Stripe Tab", status: "OPEN" } });
  return tab.id;
}

describe("guestStripeCheckoutService", () => {
  describe("startGuestStripeCheckout", () => {
    it("creates a PaymentIntent for subtotal+tax+tip and returns its clientSecret", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const { client, calls } = makeClient([{ status: 200, body: { id: "pi_1", client_secret: "pi_1_secret_abc" } }]);

      const result = await startGuestStripeCheckout(client, tabId, { type: "percent", percent: 20 }, `start-${randomUUID()}`, "pk_test_123");

      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe("https://api.stripe.com/v1/payment_intents");
      // subtotal 7.00 + tax 0.56 + tip (7*0.20=1.40) = 8.96 => 896 cents
      expect(calls[0].body).toContain("amount=896");
      expect(calls[0].body).toContain("automatic_payment_methods%5Benabled%5D=true");
      expect(result.clientSecret).toBe("pi_1_secret_abc");
      expect(result.publishableKey).toBe("pk_test_123");
      expect(result.subtotal).toBeCloseTo(7.0, 5);
      expect(result.tip).toBeCloseTo(1.4, 5);

      const stored = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: result.transactionId } });
      expect(stored.providerTransactionId).toBe("pi_1");
      expect(stored.state).toBe("PENDING");
    });

    it("reuses the existing PaymentIntent on a retried /start call with the same idempotency key, instead of creating a second one", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const idempotencyKey = `start-${randomUUID()}`;
      const { client } = makeClient([{ status: 200, body: { id: "pi_2", client_secret: "pi_2_secret" } }]);

      const first = await startGuestStripeCheckout(client, tabId, { type: "percent", percent: 18 }, idempotencyKey, "pk_test_123");

      const { client: client2, calls: calls2 } = makeClient([{ status: 200, body: { id: "pi_2", client_secret: "pi_2_secret_refetched" } }]);
      const second = await startGuestStripeCheckout(client2, tabId, { type: "percent", percent: 18 }, idempotencyKey, "pk_test_123");

      expect(second.transactionId).toBe(first.transactionId);
      expect(calls2).toHaveLength(1);
      expect(calls2[0].method).toBe("GET");
      expect(calls2[0].url).toBe("https://api.stripe.com/v1/payment_intents/pi_2");
      expect(second.clientSecret).toBe("pi_2_secret_refetched");
    });

    it("throws NothingToChargeError when the tab has no order items", async () => {
      const tabId = await createEmptyOpenTab();
      const { client } = makeClient([]);
      await expect(
        startGuestStripeCheckout(client, tabId, { type: "percent", percent: 18 }, `start-${randomUUID()}`, "pk_test_123")
      ).rejects.toThrow(NothingToChargeError);
    });

    it("throws TabNotFoundError for an unknown tab", async () => {
      const { client } = makeClient([]);
      await expect(
        startGuestStripeCheckout(client, randomUUID(), { type: "percent", percent: 18 }, `start-${randomUUID()}`, "pk_test_123")
      ).rejects.toThrow(TabNotFoundError);
    });

    it("throws TabNotOpenError once the tab is already PAID", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      await prisma.tab.update({ where: { id: tabId }, data: { status: "PAID", closedAt: new Date() } });
      const { client } = makeClient([]);
      await expect(
        startGuestStripeCheckout(client, tabId, { type: "percent", percent: 18 }, `start-${randomUUID()}`, "pk_test_123")
      ).rejects.toThrow(TabNotOpenError);
    });

    it("throws StripeCheckoutSetupError when Stripe's create call itself fails", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const { client } = makeClient([{ status: 402, body: { error: { message: "API key expired." } } }]);
      await expect(
        startGuestStripeCheckout(client, tabId, { type: "percent", percent: 18 }, `start-${randomUUID()}`, "pk_test_123")
      ).rejects.toThrow(StripeCheckoutSetupError);
    });
  });

  describe("finalizeGuestStripeCheckout", () => {
    async function startCheckout(tabId: string, piId = `pi_${randomUUID()}`) {
      const { client } = makeClient([{ status: 200, body: { id: piId, client_secret: `${piId}_secret` } }]);
      return startGuestStripeCheckout(client, tabId, { type: "percent", percent: 18 }, `start-${randomUUID()}`, "pk_test_123");
    }

    it("captures on a succeeded PaymentIntent and marks the tab PAID", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const { transactionId } = await startCheckout(tabId, "pi_ok");

      const { client } = makeClient([{ status: 200, body: { id: "pi_ok", status: "succeeded" } }]);
      const result = await finalizeGuestStripeCheckout(client, tabId, transactionId);

      expect(result.stillProcessing).toBe(false);
      expect(result.failed).toBe(false);
      expect(result.transaction.state).toBe("CAPTURED");
      expect(result.tab.status).toBe("PAID");
      // Regression guard: found live via an actual browser checkout —
      // orderItems is a required field on the frontend's Tab type, and a
      // bare tab fetch here (orderItems: undefined) crashed the whole
      // guest page the moment this response replaced the store's tab.
      expect(Array.isArray(result.tab.orderItems)).toBe(true);
      expect(result.tab.orderItems.length).toBeGreaterThan(0);

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("PAID");
    });

    it("marks FAILED when Stripe reports requires_payment_method, without touching the tab", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const { transactionId } = await startCheckout(tabId, "pi_declined");

      const { client } = makeClient([
        { status: 200, body: { id: "pi_declined", status: "requires_payment_method", last_payment_error: { message: "Your card was declined." } } },
      ]);
      const result = await finalizeGuestStripeCheckout(client, tabId, transactionId, 1, 0);

      expect(result.failed).toBe(true);
      expect(result.transaction.state).toBe("FAILED");
      expect(result.transaction.declineReason).toBe("Your card was declined.");

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("OPEN");
    });

    it("reports stillProcessing without changing state when Stripe keeps reporting processing after every retry", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const { transactionId } = await startCheckout(tabId, "pi_processing");

      const { client, calls } = makeClient([{ status: 200, body: { id: "pi_processing", status: "processing" } }]);
      const result = await finalizeGuestStripeCheckout(client, tabId, transactionId, 2, 0);

      expect(calls).toHaveLength(2); // polled the full attempt budget
      expect(result.stillProcessing).toBe(true);
      expect(result.failed).toBe(false);
      expect(result.transaction.state).toBe("PENDING");
    });

    it("is idempotent: finalizing an already-CAPTURED transaction again returns it without polling Stripe", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const { transactionId } = await startCheckout(tabId, "pi_replay");
      const { client: firstClient } = makeClient([{ status: 200, body: { id: "pi_replay", status: "succeeded" } }]);
      await finalizeGuestStripeCheckout(firstClient, tabId, transactionId);

      const { client: secondClient, calls } = makeClient([]);
      const result = await finalizeGuestStripeCheckout(secondClient, tabId, transactionId);

      expect(calls).toHaveLength(0);
      expect(result.transaction.state).toBe("CAPTURED");
      expect(result.stillProcessing).toBe(false);
      expect(result.failed).toBe(false);
    });

    it("throws TransactionNotFoundError when the transaction belongs to a different tab", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const otherTabId = await createOpenTabWithPint("5.00");
      const { transactionId } = await startCheckout(tabId, "pi_wrong_tab");

      const { client } = makeClient([]);
      await expect(finalizeGuestStripeCheckout(client, otherTabId, transactionId)).rejects.toThrow(TransactionNotFoundError);
    });

    it("throws TransactionNotFoundError for an unknown transaction id", async () => {
      const tabId = await createOpenTabWithPint("7.00");
      const { client } = makeClient([]);
      await expect(finalizeGuestStripeCheckout(client, tabId, randomUUID())).rejects.toThrow(TransactionNotFoundError);
    });
  });
});
