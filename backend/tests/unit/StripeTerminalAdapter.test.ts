// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { StripeTerminalAdapter } from "../../src/payments/adapters/StripeTerminalAdapter.js";
import type { HttpClient } from "../../src/payments/adapters/GenericRESTAdapter.js";

function makeClient(responses: { status: number; body: unknown }[]) {
  const calls: any[] = [];
  let i = 0;
  const client: HttpClient = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    return { status: r.status, json: async () => r.body };
  };
  return { client, calls };
}

const config = { secretKey: "sk_test_123" };

/**
 * Real Stripe rejects confirm:true on a card_present PaymentIntent with no
 * payment_method — verified 2026-09-01 against a live sandbox — so
 * preAuthorize always needs a reader to dispatch to; these tests use a 0ms
 * poll interval so the reader-action poll loop doesn't actually wait on
 * real timers.
 */
function makeAdapter(client: HttpClient) {
  return new StripeTerminalAdapter(client, 0);
}

describe("StripeTerminalAdapter", () => {
  it("creates a PaymentIntent, dispatches it to the reader, and polls until the reader action succeeds", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { id: "pi_abc123", status: "requires_payment_method" } }, // create
      { status: 200, body: { action: { status: "in_progress" } } }, // reader dispatch response
      { status: 200, body: { action: { status: "in_progress" } } }, // first poll: still waiting on the card
      { status: 200, body: { action: { status: "succeeded" } } }, // second poll: card collected
      {
        status: 200,
        body: {
          id: "pi_abc123",
          status: "requires_capture",
          charges: { data: [{ payment_method_details: { card_present: { last4: "4242" } } }] },
        },
      }, // final PaymentIntent fetch
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, readerId: "tmr_default" });

    const result = await adapter.preAuthorize({ amount: 15, idempotencyKey: "idem-1" });

    expect(calls[0].url).toBe("https://api.stripe.com/v1/payment_intents");
    expect(calls[0].method).toBe("POST");
    // Distinct keys per Stripe call — reusing one across the create and
    // dispatch calls gets rejected outright by Stripe (see class doc
    // comment). GETs (the polling calls) carry no key at all.
    expect(calls[0].headers["Idempotency-Key"]).toBe("idem-1:create");
    expect(calls[0].headers["Authorization"]).toBe("Bearer sk_test_123");
    // Stripe's API is form-encoded, not JSON — amount is in cents. No
    // confirm:true — see the class doc comment for why.
    expect(calls[0].body).toContain("amount=1500");
    expect(calls[0].body).toContain("capture_method=manual");
    expect(calls[0].body).not.toContain("confirm");

    expect(calls[1].url).toBe("https://api.stripe.com/v1/terminal/readers/tmr_default/process_payment_intent");
    expect(calls[1].headers["Idempotency-Key"]).toBe("idem-1:dispatch");
    expect(calls[1].body).toContain("payment_intent=pi_abc123");
    expect(calls[2].url).toBe("https://api.stripe.com/v1/terminal/readers/tmr_default");
    expect(calls[2].headers["Idempotency-Key"]).toBeUndefined();
    expect(calls[4].url).toBe("https://api.stripe.com/v1/payment_intents/pi_abc123");
    expect(calls[4].headers["Idempotency-Key"]).toBeUndefined();

    expect(result.success).toBe(true);
    expect(result.providerTransactionId).toBe("pi_abc123");
    expect(result.cardLastFour).toBe("4242");
  });

  it("presents Stripe's test card on a simulated reader, so a test-mode checkout completes", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { id: "pi_sim", status: "requires_payment_method" } }, // create
      { status: 200, body: { device_type: "simulated_wisepos_e", action: { status: "in_progress" } } }, // dispatch
      { status: 200, body: { id: "tmr_sim", action: { status: "in_progress" } } }, // present_payment_method
      { status: 200, body: { action: { status: "succeeded" } } }, // poll
      { status: 200, body: { id: "pi_sim", status: "requires_capture" } }, // final fetch
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, readerId: "tmr_sim" });

    const result = await adapter.preAuthorize({ amount: 5, idempotencyKey: "idem-sim" });

    expect(calls[2].url).toBe("https://api.stripe.com/v1/test_helpers/terminal/readers/tmr_sim/present_payment_method");
    expect(calls[2].headers["Idempotency-Key"]).toBe("idem-sim:present");
    expect(result.success).toBe(true);
  });

  it("never calls the test helper for a real reader", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { id: "pi_real", status: "requires_payment_method" } },
      { status: 200, body: { device_type: "bbpos_wisepos_e", action: { status: "in_progress" } } },
      { status: 200, body: { action: { status: "succeeded" } } },
      { status: 200, body: { id: "pi_real", status: "requires_capture" } },
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, readerId: "tmr_real" });
    await adapter.preAuthorize({ amount: 5, idempotencyKey: "idem-real" });
    expect(calls.some((c) => String(c.url).includes("test_helpers"))).toBe(false);
  });

  it("fails cleanly when no reader is configured, without ever attempting confirm:true", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { id: "pi_noreader", status: "requires_payment_method" } }]);
    const adapter = makeAdapter(client);
    await adapter.initialize(config); // no readerId

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-noreader" });

    expect(calls).toHaveLength(1); // only the create call — never dispatched anywhere
    expect(result.success).toBe(false);
    expect(result.declineReason).toMatch(/no terminal reader configured/i);
  });

  it("uses metadata.readerId over the configured default reader", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { id: "pi_x", status: "requires_payment_method" } },
      { status: 200, body: { action: { status: "in_progress" } } },
      { status: 200, body: { action: { status: "succeeded" } } },
      { status: 200, body: { id: "pi_x", status: "requires_capture" } },
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, readerId: "tmr_default" });

    await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-override", metadata: { readerId: "tmr_override" } });

    expect(calls[1].url).toBe("https://api.stripe.com/v1/terminal/readers/tmr_override/process_payment_intent");
  });

  it("treats a failed reader action as a decline", async () => {
    const { client } = makeClient([
      { status: 200, body: { id: "pi_fail", status: "requires_payment_method" } },
      { status: 200, body: { action: { status: "in_progress" } } },
      { status: 200, body: { action: { status: "failed", failure_message: "Your card was declined." } } },
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, readerId: "tmr_default" });

    const result = await adapter.preAuthorize({ amount: 999, idempotencyKey: "idem-2" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toBe("Your card was declined.");
  });

  it("fails if the reader never resolves before the poll timeout", async () => {
    const { client } = makeClient([
      { status: 200, body: { id: "pi_slow", status: "requires_payment_method" } },
      { status: 200, body: { action: { status: "in_progress" } } },
      { status: 200, body: { action: { status: "in_progress" } } },
    ]);
    const adapter = new StripeTerminalAdapter(client, 0, 0); // 0ms timeout: times out on the very first poll
    await adapter.initialize({ ...config, readerId: "tmr_default" });

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-timeout" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toMatch(/timed out/i);
  });

  it("saveCardForLaterUse: creates a Customer first, requests setup_future_usage + allow_redisplay, and surfaces the generated_card", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { id: "cus_1" } }, // customer create
      { status: 200, body: { id: "pi_abc123", status: "requires_payment_method" } }, // PI create
      { status: 200, body: { action: { status: "in_progress" } } }, // reader dispatch
      { status: 200, body: { action: { status: "succeeded" } } }, // poll
      {
        status: 200,
        body: {
          id: "pi_abc123",
          status: "requires_capture",
          latest_charge: { payment_method_details: { card_present: { generated_card: "pm_generated_1" } } },
        },
      }, // final fetch, expanded
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, readerId: "tmr_default" });

    const result = await adapter.preAuthorize({ amount: 15, idempotencyKey: "idem-save", saveCardForLaterUse: true });

    expect(calls[0].url).toBe("https://api.stripe.com/v1/customers");
    expect(calls[1].body).toContain("customer=cus_1");
    expect(calls[1].body).toContain("setup_future_usage=off_session");
    expect(calls[2].body).toContain("process_config%5Ballow_redisplay%5D=always");
    expect(calls[4].url).toContain("expand");

    expect(result.success).toBe(true);
    expect(result.providerCustomerId).toBe("cus_1");
    expect(result.savedPaymentMethodId).toBe("pm_generated_1");
  });

  it("doesn't attach providerCustomerId/savedPaymentMethodId when Stripe returns no generated_card", async () => {
    const { client } = makeClient([
      { status: 200, body: { id: "cus_1" } },
      { status: 200, body: { id: "pi_abc123", status: "requires_payment_method" } },
      { status: 200, body: { action: { status: "in_progress" } } },
      { status: 200, body: { action: { status: "succeeded" } } },
      { status: 200, body: { id: "pi_abc123", status: "requires_capture", latest_charge: {} } },
    ]);
    const adapter = makeAdapter(client);
    await adapter.initialize({ ...config, readerId: "tmr_default" });

    const result = await adapter.preAuthorize({ amount: 15, idempotencyKey: "idem-nogenerated", saveCardForLaterUse: true });

    expect(result.success).toBe(true);
    expect(result.providerCustomerId).toBeUndefined();
    expect(result.savedPaymentMethodId).toBeUndefined();
  });

  it("charges a saved card as a brand-new online PaymentIntent, no reader involved", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { id: "pi_late", status: "succeeded" } }]);
    const adapter = makeAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.chargeSavedPaymentMethod({
      providerCustomerId: "cus_1",
      savedPaymentMethodId: "pm_generated_1",
      amount: 1.5,
      idempotencyKey: "idem-late-tip",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.stripe.com/v1/payment_intents");
    expect(calls[0].body).toContain("amount=150");
    expect(calls[0].body).toContain("customer=cus_1");
    expect(calls[0].body).toContain("payment_method=pm_generated_1");
    expect(calls[0].body).toContain("off_session=true");
    expect(calls[0].body).toContain("confirm=true");
    expect(result.success).toBe(true);
  });

  it("captures the full authorized amount with no eligibility check when amountToCapture is omitted", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { id: "pi_abc123", status: "succeeded" } }]);
    const adapter = new StripeTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.capture({ providerTransactionId: "pi_abc123", idempotencyKey: "idem-4" });

    expect(calls).toHaveLength(1); // no GET/eligibility check — nothing suggests an overcapture
    expect(calls[0].url).toBe("https://api.stripe.com/v1/payment_intents/pi_abc123/capture");
    expect(result.success).toBe(true);
  });

  it("checks overcapture eligibility first when amountToCapture exceeds the original authorization, and captures if supported", async () => {
    const { client, calls } = makeClient([
      {
        status: 200,
        body: { amount: 1000, latest_charge: { payment_method_details: { card_present: { overcapture_supported: true } } } },
      },
      { status: 200, body: { id: "pi_abc123", status: "succeeded" } },
    ]);
    const adapter = new StripeTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.capture({ providerTransactionId: "pi_abc123", amountToCapture: 12.5, idempotencyKey: "idem-4" });

    expect(calls[0].url).toContain("/payment_intents/pi_abc123?");
    expect(calls[0].url).toContain("expand");
    expect(calls[1].url).toBe("https://api.stripe.com/v1/payment_intents/pi_abc123/capture");
    expect(calls[1].body).toContain("amount_to_capture=1250");
    expect(result.success).toBe(true);
  });

  it("fails cleanly instead of attempting the capture when overcapture isn't supported for the charge", async () => {
    const { client, calls } = makeClient([
      {
        status: 200,
        body: { amount: 1000, latest_charge: { payment_method_details: { card_present: { overcapture_supported: false } } } },
      },
    ]);
    const adapter = new StripeTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.capture({ providerTransactionId: "pi_abc123", amountToCapture: 12.5, idempotencyKey: "idem-4" });

    expect(calls).toHaveLength(1); // never even attempted the capture call
    expect(result.success).toBe(false);
    expect(result.declineReason).toMatch(/overcapture/i);
  });

  it("refunds a PaymentIntent", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { id: "re_1", status: "succeeded" } }]);
    const adapter = new StripeTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.refund({ providerTransactionId: "pi_abc123", amount: 5, idempotencyKey: "idem-5" });

    expect(calls[0].url).toBe("https://api.stripe.com/v1/refunds");
    expect(calls[0].body).toContain("payment_intent=pi_abc123");
    expect(calls[0].body).toContain("amount=500");
    expect(result.success).toBe(true);
  });

  it("fails cleanly instead of attempting a call Stripe rejects — adjustTip has no valid mechanism for card_present", async () => {
    const { client, calls } = makeClient([]);
    const adapter = new StripeTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.adjustTip();

    expect(calls).toHaveLength(0); // never even attempts the (invalid) update call
    expect(result.success).toBe(false);
    expect(result.declineReason).toMatch(/chargeSavedPaymentMethod/i);
  });

  it("treats a non-2xx HTTP response (e.g. an API error) as a failure", async () => {
    const { client } = makeClient([{ status: 402, body: { error: { message: "Your card has insufficient funds." } } }]);
    const adapter = new StripeTerminalAdapter(client);
    await adapter.initialize(config);

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-7" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toBe("Your card has insufficient funds.");
  });

  it("throws a clear error if used before initialize()", async () => {
    const { client } = makeClient([]);
    const adapter = new StripeTerminalAdapter(client);
    await expect(adapter.preAuthorize({ amount: 1, idempotencyKey: "x" })).rejects.toThrow(/initialize/i);
  });
});
