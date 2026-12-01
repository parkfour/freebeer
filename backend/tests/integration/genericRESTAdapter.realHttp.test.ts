// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { GenericRESTAdapter } from "../../src/payments/adapters/GenericRESTAdapter.js";
import { defaultHttpClient } from "../../src/payments/index.js";

/**
 * GenericRESTAdapter's unit tests (tests/unit/GenericRESTAdapter.test.ts)
 * mock HttpClient entirely, so they only prove the request/response field
 * MAPPING logic is internally consistent — they never actually exercise a
 * real fetch() call, real JSON serialization/deserialization over the
 * wire, or real HTTP headers. Since GenericRESTAdapter has no single
 * canonical live provider to test against (unlike Stripe/Square — it's a
 * bring-your-own-gateway config wrapper by design), this stands up a
 * small local HTTP server that behaves like an irregular legacy payment
 * gateway (deliberately different field names, same convention as the
 * unit tests' baseConfig fixture) and drives the adapter against it using
 * `defaultHttpClient` — the exact fetch-based client production actually
 * uses (payments/index.ts), not a mock.
 */

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

let server: Server;
let baseUrl: string;
let receivedRequests: Array<{ method: string; url: string; headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> }>;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await readJsonBody(req);
    receivedRequests.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });

    if (req.url === "/v1/charge" && req.method === "POST") {
      // A special sentinel amount to exercise the decline path over real HTTP.
      if (body.transaction_total_cents === 99999) {
        return send(res, 200, { approved: false, decline_reason: "insufficient_funds" });
      }
      return send(res, 200, { approved: true, auth_code: `srv_${randomUUID()}`, card_last4: "4242" });
    }
    if (req.url === "/v1/charge/capture" && req.method === "POST") {
      return send(res, 200, { approved: true, auth_code: body.auth_code });
    }
    if (req.url === "/v1/charge/refund" && req.method === "POST") {
      return send(res, 200, { approved: true, auth_code: body.auth_code });
    }
    if (req.url === "/v1/charge/tip" && req.method === "PATCH") {
      return send(res, 200, { approved: true, auth_code: body.auth_code });
    }
    if (req.url === "/v1/charge/error-case" && req.method === "POST") {
      // No "approved" field at all — proves the HTTP-status fallback works over a real response too.
      return send(res, 500, { message: "internal server error" });
    }
    send(res, 404, { message: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("expected a real listening port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

beforeEach(() => {
  receivedRequests = [];
});

const config = {
  baseUrl: "", // set per-test from the live server's baseUrl
  headers: { Authorization: "Bearer real-http-test-key" },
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

describe("GenericRESTAdapter over a real HTTP round-trip", () => {
  it("pre-authorizes against a real HTTP server, correctly serializing the mapped request and parsing the mapped response", async () => {
    const adapter = new GenericRESTAdapter(defaultHttpClient);
    await adapter.initialize({ ...config, baseUrl });

    const result = await adapter.preAuthorize({ amount: 15, idempotencyKey: "idem-real-1" });

    expect(receivedRequests).toHaveLength(1);
    expect(receivedRequests[0].method).toBe("POST");
    expect(receivedRequests[0].url).toBe("/v1/charge");
    expect(receivedRequests[0].headers["authorization"]).toBe("Bearer real-http-test-key");
    expect(receivedRequests[0].headers["x-idempotency-key"]).toBe("idem-real-1");
    expect(receivedRequests[0].body).toEqual({ transaction_total_cents: 1500 });

    expect(result.success).toBe(true);
    expect(result.providerTransactionId).toMatch(/^srv_/);
    expect(result.cardLastFour).toBe("4242");
  });

  it("parses a real HTTP decline response using the configured field names", async () => {
    const adapter = new GenericRESTAdapter(defaultHttpClient);
    await adapter.initialize({ ...config, baseUrl });

    const result = await adapter.preAuthorize({ amount: 999.99, idempotencyKey: "idem-real-2" });

    expect(result.success).toBe(false);
    expect(result.declineReason).toBe("insufficient_funds");
  });

  it("runs a full preauth -> capture -> tip -> refund cycle over real HTTP, threading providerTransactionId through each call", async () => {
    const adapter = new GenericRESTAdapter(defaultHttpClient);
    await adapter.initialize({ ...config, baseUrl });

    const auth = await adapter.preAuthorize({ amount: 20, idempotencyKey: "idem-real-3" });
    expect(auth.success).toBe(true);
    const providerTransactionId = auth.providerTransactionId!;

    const captured = await adapter.capture({ providerTransactionId, amountToCapture: 22, idempotencyKey: "idem-real-3:capture" });
    expect(captured.success).toBe(true);
    expect(receivedRequests[1].body).toEqual({ auth_code: providerTransactionId, capture_cents: 2200 });

    const tipped = await adapter.adjustTip({ providerTransactionId, tipAmount: 2, idempotencyKey: "idem-real-3:tip" });
    expect(tipped.success).toBe(true);
    expect(receivedRequests[2].method).toBe("PATCH");
    expect(receivedRequests[2].body).toEqual({ auth_code: providerTransactionId, tip_cents: 200 });

    const refunded = await adapter.refund({
      providerTransactionId,
      amount: 22,
      reason: "customer request",
      idempotencyKey: "idem-real-3:refund",
    });
    expect(refunded.success).toBe(true);
    expect(receivedRequests[3].body).toEqual({ auth_code: providerTransactionId, refund_cents: 2200, note: "customer request" });
  });

  it("falls back to a real non-2xx HTTP status as a failure when the response body has no mapped success field", async () => {
    const adapter = new GenericRESTAdapter(defaultHttpClient);
    await adapter.initialize({
      ...config,
      baseUrl,
      endpoints: { ...config.endpoints, preAuthorize: { ...config.endpoints.preAuthorize, path: "/v1/charge/error-case" } },
    });

    const result = await adapter.preAuthorize({ amount: 10, idempotencyKey: "idem-real-4" });

    expect(result.success).toBe(false);
  });
});
