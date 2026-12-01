// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  AuthRequest,
  CaptureRequest,
  PaymentAdapter,
  PaymentResult,
  RefundRequest,
  TerminalStatus,
  TipRequest,
} from "../PaymentAdapter.js";

export interface HttpResponse {
  status: number;
  json(): Promise<unknown>;
}

/** Injectable so tests never make a real network call — same pattern as this project's other LAN/socket drivers. */
export type HttpClient = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<HttpResponse>;

export interface EndpointConfig {
  method: string;
  path: string;
  /** canonical field name -> the processor's field name, for building the outgoing JSON body. */
  requestMapping?: Record<string, string>;
  /** the processor's field name -> canonical field name, for parsing the JSON response. */
  responseMapping?: Record<string, string>;
}

export interface GenericRESTConfig {
  baseUrl: string;
  headers?: Record<string, string>;
  /** If set, the idempotency key is sent as this HTTP header (in addition to any body field mapping, if configured). */
  idempotencyKeyHeader?: string;
  endpoints: {
    preAuthorize: EndpointConfig;
    capture: EndpointConfig;
    refund: EndpointConfig;
    adjustTip: EndpointConfig;
  };
}

/**
 * Adapter for arbitrary/legacy REST payment gateways that don't have a
 * purpose-built adapter here. A JSON config maps this project's canonical
 * request/response field names to whatever irregular names a given
 * processor actually uses (e.g. our `amountCents` -> their
 * `transaction_total_cents`), so a new gateway can be wired up entirely
 * through configuration — no code changes, no recompiling.
 */
export class GenericRESTAdapter implements PaymentAdapter {
  private config: GenericRESTConfig | null = null;

  constructor(private http: HttpClient) {}

  async initialize(config: Record<string, unknown>): Promise<void> {
    this.config = config as unknown as GenericRESTConfig;
  }

  private requireConfig(): GenericRESTConfig {
    if (!this.config) {
      throw new Error("GenericRESTAdapter used before initialize() was called with a config.");
    }
    return this.config;
  }

  private async call(endpoint: EndpointConfig, canonicalValues: Record<string, unknown>, idempotencyKey: string): Promise<PaymentResult> {
    const config = this.requireConfig();

    const body: Record<string, unknown> = {};
    for (const [canonicalKey, theirKey] of Object.entries(endpoint.requestMapping ?? {})) {
      const value = canonicalValues[canonicalKey];
      if (value !== undefined) body[theirKey] = value;
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...config.headers,
    };
    if (config.idempotencyKeyHeader) {
      headers[config.idempotencyKeyHeader] = idempotencyKey;
    }

    const res = await this.http(`${config.baseUrl}${endpoint.path}`, {
      method: endpoint.method,
      headers,
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as Record<string, unknown>;

    const parsed: Record<string, unknown> = {};
    for (const [theirKey, canonicalKey] of Object.entries(endpoint.responseMapping ?? {})) {
      if (json[theirKey] !== undefined) parsed[canonicalKey] = json[theirKey];
    }

    const success = parsed.success !== undefined ? Boolean(parsed.success) : res.status >= 200 && res.status < 300;

    const result: PaymentResult = { success, raw: json };
    if (typeof parsed.providerTransactionId === "string") result.providerTransactionId = parsed.providerTransactionId;
    if (typeof parsed.cardLastFour === "string") result.cardLastFour = parsed.cardLastFour;
    if (typeof parsed.declineReason === "string") result.declineReason = parsed.declineReason;
    return result;
  }

  async preAuthorize(params: AuthRequest): Promise<PaymentResult> {
    const config = this.requireConfig();
    return this.call(
      config.endpoints.preAuthorize,
      { amountCents: Math.round(params.amount * 100), idempotencyKey: params.idempotencyKey },
      params.idempotencyKey
    );
  }

  async capture(params: CaptureRequest): Promise<PaymentResult> {
    const config = this.requireConfig();
    return this.call(
      config.endpoints.capture,
      {
        providerTransactionId: params.providerTransactionId,
        amountToCaptureCents: params.amountToCapture !== undefined ? Math.round(params.amountToCapture * 100) : undefined,
        idempotencyKey: params.idempotencyKey,
      },
      params.idempotencyKey
    );
  }

  async refund(params: RefundRequest): Promise<PaymentResult> {
    const config = this.requireConfig();
    return this.call(
      config.endpoints.refund,
      {
        providerTransactionId: params.providerTransactionId,
        refundAmountCents: params.amount !== undefined ? Math.round(params.amount * 100) : undefined,
        reason: params.reason,
        idempotencyKey: params.idempotencyKey,
      },
      params.idempotencyKey
    );
  }

  async adjustTip(params: TipRequest): Promise<PaymentResult> {
    const config = this.requireConfig();
    return this.call(
      config.endpoints.adjustTip,
      {
        providerTransactionId: params.providerTransactionId,
        tipAmountCents: Math.round(params.tipAmount * 100),
        idempotencyKey: params.idempotencyKey,
      },
      params.idempotencyKey
    );
  }

  // No endpoint config format exists yet for "charge a saved card" —
  // whatever processor a GenericRESTAdapter is configured for would need
  // its own field mapping worked out against real docs/credentials first,
  // matching how every other endpoint here required a real config shape.
  async chargeSavedPaymentMethod(): Promise<PaymentResult> {
    return { success: false, declineReason: "Charging a saved card is not supported by this payment provider." };
  }

  async getStatus(): Promise<TerminalStatus> {
    // No status endpoint in the config format (processors vary too much
    // here to standardize) — a configured adapter is assumed reachable;
    // real failures surface per-call instead.
    return { online: true };
  }
}
