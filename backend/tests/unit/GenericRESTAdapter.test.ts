// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { GenericRESTAdapter, type HttpClient } from "../../src/payments/adapters/GenericRESTAdapter.js";

function makeClient(responses: { status: number; body: unknown }[]): { client: HttpClient; calls: any[] } {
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

const baseConfig = {
  baseUrl: "https://legacy-processor.example.com",
  headers: { Authorization: "Bearer test-key" },
  idempotencyKeyHeader: "X-Idempotency-Key",
  endpoints: {
    preAuthorize: {
      method: "POST",
      path: "/v1/charge",
      requestMapping: { amountCents: "transaction_total_cents" },
      responseMapping: {
        approved: "success",
        auth_code: "providerTransactionId",
        decline_reason: "declineReason",
        card_last4: "cardLastFour",
      },
    },
    capture: {
      method: "POST",
      path: "/v1/charge/capture",
      requestMapping: { providerTransactionId: "auth_code", amountToCaptureCents: "capture_cents" },
      responseMapping: { approved: "success", auth_code: "providerTransactionId" },
    },
    refund: {
      method: "POST",
      path: "/v1/charge/refund",
      requestMapping: { providerTransactionId: "auth_code", refundAmountCents: "refund_cents", reason: "note" },
      responseMapping: { approved: "success", auth_code: "providerTransactionId" },
    },
    adjustTip: {
      method: "PATCH",
      path: "/v1/charge/tip",
      requestMapping: { providerTransactionId: "auth_code", tipAmountCents: "tip_cents" },
      responseMapping: { approved: "success", auth_code: "providerTransactionId" },
    },
  },
};

describe("GenericRESTAdapter", () => {
  it("maps our canonical request fields to the processor's irregular field names", async () => {
    const { client, calls } = makeClient([
      { status: 200, body: { approved: true, auth_code: "legacy-123", card_last4: "4242" } },
    ]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    await adapter.preAuthorize({ amount: 15, idempotencyKey: "idem-1" });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://legacy-processor.example.com/v1/charge");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ transaction_total_cents: 1500 });
  });

  it("sends the idempotency key as the configured header, not in the body unless mapped", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { approved: true, auth_code: "x" } }]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    await adapter.preAuthorize({ amount: 5, idempotencyKey: "idem-2" });

    expect(calls[0].headers["X-Idempotency-Key"]).toBe("idem-2");
    expect(calls[0].headers["Authorization"]).toBe("Bearer test-key");
  });

  it("parses the processor's irregular response shape back into our canonical PaymentResult", async () => {
    const { client } = makeClient([
      { status: 200, body: { approved: true, auth_code: "legacy-456", card_last4: "1234" } },
    ]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    const result = await adapter.preAuthorize({ amount: 20, idempotencyKey: "idem-3" });

    expect(result).toEqual({
      success: true,
      providerTransactionId: "legacy-456",
      cardLastFour: "1234",
      raw: { approved: true, auth_code: "legacy-456", card_last4: "1234" },
    });
  });

  it("parses a decline response using the configured field names", async () => {
    const { client } = makeClient([{ status: 200, body: { approved: false, decline_reason: "insufficient_funds" } }]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    const result = await adapter.preAuthorize({ amount: 999, idempotencyKey: "idem-4" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toBe("insufficient_funds");
  });

  it("falls back to treating a non-2xx HTTP status as a failure, even if the response body doesn't map success explicitly", async () => {
    const { client } = makeClient([{ status: 500, body: { error: "internal error, no 'approved' field at all" } }]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-5" });

    expect(result.success).toBe(false);
  });

  it("maps capture requests using providerTransactionId and an explicit capture amount", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { approved: true, auth_code: "legacy-1" } }]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    await adapter.capture({ providerTransactionId: "legacy-1", amountToCapture: 12.5, idempotencyKey: "idem-6" });

    expect(calls[0].url).toBe("https://legacy-processor.example.com/v1/charge/capture");
    expect(calls[0].body).toEqual({ auth_code: "legacy-1", capture_cents: 1250 });
  });

  it("maps refund requests including an optional reason", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { approved: true, auth_code: "legacy-1" } }]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    await adapter.refund({
      providerTransactionId: "legacy-1",
      amount: 5,
      reason: "customer request",
      idempotencyKey: "idem-7",
    });

    expect(calls[0].url).toBe("https://legacy-processor.example.com/v1/charge/refund");
    expect(calls[0].body).toEqual({ auth_code: "legacy-1", refund_cents: 500, note: "customer request" });
  });

  it("maps tip-adjustment requests", async () => {
    const { client, calls } = makeClient([{ status: 200, body: { approved: true, auth_code: "legacy-1" } }]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);

    await adapter.adjustTip({ providerTransactionId: "legacy-1", tipAmount: 3.5, idempotencyKey: "idem-8" });

    expect(calls[0].method).toBe("PATCH");
    expect(calls[0].body).toEqual({ auth_code: "legacy-1", tip_cents: 350 });
  });

  it("reports itself online without making a network call (no status endpoint configured)", async () => {
    const { client } = makeClient([]);
    const adapter = new GenericRESTAdapter(client);
    await adapter.initialize(baseConfig);
    const status = await adapter.getStatus();
    expect(status.online).toBe(true);
  });

  it("throws a clear error if used before initialize()", async () => {
    const { client } = makeClient([]);
    const adapter = new GenericRESTAdapter(client);
    await expect(adapter.preAuthorize({ amount: 1, idempotencyKey: "x" })).rejects.toThrow(/initialize/i);
  });
});
