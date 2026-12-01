// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { SquareTerminalAdapter } from "../../src/payments/adapters/SquareTerminalAdapter.js";
import type { HttpClient } from "../../src/payments/adapters/GenericRESTAdapter.js";

function makeClient(responses: { status: number; body: unknown }[]) {
  const calls: any[] = [];
  let i = 0;
  const client: HttpClient = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body as string) : undefined });
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    return { status: r.status, json: async () => r.body };
  };
  return { client, calls };
}

const config = { accessToken: "sq_token_123", deviceId: "device-abc" };

/**
 * Real Square doesn't complete a Terminal Checkout synchronously in the
 * create response — verified 2026-09-01 against a live sandbox — so
 * preAuthorize always polls GetTerminalCheckout afterward; these tests use
 * a 0ms poll interval so that loop doesn't actually wait on real timers.
 */
function makeAdapter(client: HttpClient) {
  return new SquareTerminalAdapter(client, 0);
}

describe("SquareTerminalAdapter", () => {
  it("creates a Terminal Checkout with the idempotency key in the JSON body, then polls until it completes", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { checkout: { id: "chkout_1", status: "PENDING" } } }, // create
      { status: 200, body: { checkout: { id: "chkout_1", status: "IN_PROGRESS" } } }, // first poll
      { status: 200, body: { checkout: { id: "chkout_1", status: "COMPLETED", payment_ids: ["payment_1"] } } }, // second poll
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.preAuthorize({ amount: 15, idempotencyKey: "idem-1" });

    expect(calls[0].url).toBe("https://connect.squareup.com/v2/terminals/checkouts");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].headers["Authorization"]).toBe("Bearer sq_token_123");
    expect(calls[0].headers["Square-Version"]).toBeTruthy();
    expect(calls[0].body.idempotency_key).toBe("idem-1");
    expect(calls[0].body.checkout.amount_money).toEqual({ amount: 1500, currency: "USD" });
    expect(calls[0].body.checkout.device_options.device_id).toBe("device-abc");
    // Requests true delayed capture — without this Square auto-captures
    // the instant the checkout completes (verified live 2026-09-01).
    expect(calls[0].body.checkout.payment_options).toEqual({ autocomplete: false });
    // "DIRECT" is not a valid payment_type value at all (verified live) — never sent.
    expect(calls[0].body.checkout.payment_type).toBeUndefined();
    expect(calls[1].url).toBe("https://connect.squareup.com/v2/terminals/checkouts/chkout_1");
    expect(calls[1].method).toBe("GET");

    expect(result.success).toBe(true);
    expect(result.providerTransactionId).toBe("payment_1");
  });

  it("uses the sandbox host when config.environment is 'sandbox'", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { checkout: { id: "chkout_1", status: "COMPLETED", payment_ids: ["payment_1"] } } }]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, environment: "sandbox" });

    await adapter.preAuthorize({ amount: 15, idempotencyKey: "idem-sandbox" });

    expect(calls[0].url).toBe("https://connect.squareupsandbox.com/v2/terminals/checkouts");
    expect(calls[1].url).toBe("https://connect.squareupsandbox.com/v2/terminals/checkouts/chkout_1");
  });

  it("treats a CANCELED checkout as a decline", async () => {
    const { client } = makeClient([
      { status: 200, body: { checkout: { id: "chkout_2", status: "PENDING" } } },
      { status: 200, body: { checkout: { id: "chkout_2", status: "CANCELED", cancel_reason: "BUYER_CANCELED" } } },
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-2" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toBe("BUYER_CANCELED");
  });

  it("fails if the checkout never resolves before the poll timeout", async () => {
    const { client } = makeClient([
      { status: 200, body: { checkout: { id: "chkout_3", status: "PENDING" } } },
      { status: 200, body: { checkout: { id: "chkout_3", status: "IN_PROGRESS" } } },
    ]);
    const adapter = new SquareTerminalAdapter(client, 0, 0); // 0ms timeout: times out on the very first poll
    await adapter.initialize(config);

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-timeout" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toMatch(/timed out/i);
  });

  it("completes (captures) a payment with no eligibility check when amountToCapture is omitted", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { payment: { id: "payment_1", status: "COMPLETED" } } }]);
    const adapter = new SquareTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.capture({ providerTransactionId: "payment_1", idempotencyKey: "idem-3" });

    expect(calls).toHaveLength(1); // no GET/tip check — nothing suggests a tip
    expect(calls[0].url).toBe("https://connect.squareup.com/v2/payments/payment_1/complete");
    expect(result.success).toBe(true);
  });

  it("sets tip_money via UpdatePayment before completing when amountToCapture exceeds the original authorization", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { payment: { amount_money: { amount: 1000, currency: "USD" } } } }, // GET current payment
      { status: 200, body: { payment: { id: "payment_1", status: "APPROVED" } } }, // PUT set tip
      { status: 200, body: { payment: { id: "payment_1", status: "COMPLETED" } } }, // POST complete
    ]);
    const adapter = new SquareTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.capture({ providerTransactionId: "payment_1", amountToCapture: 12, idempotencyKey: "idem-3" });

    expect(calls[0].url).toBe("https://connect.squareup.com/v2/payments/payment_1");
    expect(calls[0].method).toBe("GET");
    expect(calls[1].url).toBe("https://connect.squareup.com/v2/payments/payment_1");
    expect(calls[1].method).toBe("PUT");
    expect(calls[1].body.idempotency_key).toBe("idem-3:tip");
    expect(calls[1].body.payment.tip_money).toEqual({ amount: 200, currency: "USD" }); // 1200 - 1000
    expect(calls[2].url).toBe("https://connect.squareup.com/v2/payments/payment_1/complete");
    expect(result.success).toBe(true);
  });

  it("refunds a payment with the idempotency key in the body", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { refund: { id: "refund_1", status: "COMPLETED" } } }]);
    const adapter = new SquareTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.refund({ providerTransactionId: "payment_1", amount: 5, idempotencyKey: "idem-4" });

    expect(calls[0].url).toBe("https://connect.squareup.com/v2/refunds");
    expect(calls[0].body.idempotency_key).toBe("idem-4");
    expect(calls[0].body.payment_id).toBe("payment_1");
    expect(calls[0].body.amount_money).toEqual({ amount: 500, currency: "USD" });
    expect(result.success).toBe(true);
  });

  it("adjusts the tip_money on a payment via PUT, with idempotency_key in the body", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { payment: { id: "payment_1", status: "APPROVED" } } }]);
    const adapter = new SquareTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.adjustTip({ providerTransactionId: "payment_1", tipAmount: 3, idempotencyKey: "idem-5" });

    // Verified live 2026-09-01: UpdatePayment is PUT, not POST (POST is a
    // plain 404), and idempotency_key is a required body field.
    expect(calls[0].url).toBe("https://connect.squareup.com/v2/payments/payment_1");
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].body.idempotency_key).toBe("idem-5");
    expect(calls[0].body.payment.tip_money).toEqual({ amount: 300, currency: "USD" });
    expect(result.success).toBe(true);
  });

  it("treats a non-2xx response (e.g. Square error envelope) as a failure", async () => {
    const { client } = makeClient([{ status: 400, body: { errors: [{ detail: "Card declined." }] } }]);
    const adapter = new SquareTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-6" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toBe("Card declined.");
  });

  it("throws a clear error if used before initialize()", async () => {
    const { client } = makeClient([]);
    const adapter = new SquareTerminalAdapter(client);
    await expect(adapter.preAuthorize({ amount: 1, idempotencyKey: "x" })).rejects.toThrow(/initialize/i);
  });
});
