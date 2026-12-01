// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PaymentResult } from "./PaymentAdapter.js";
import type { HttpClient } from "./adapters/GenericRESTAdapter.js";

export interface StripeCallResult {
  status: number;
  json: Record<string, unknown>;
}

/**
 * The raw-REST plumbing shared by every Stripe integration in this
 * codebase (form-urlencoded bodies — Stripe's API doesn't accept JSON —
 * with the `Idempotency-Key` header Stripe itself deduplicates on),
 * extracted out of StripeTerminalAdapter so a second Stripe integration
 * (guest online checkout) doesn't duplicate the same request-building
 * logic. StripeTerminalAdapter's card_present-specific behavior
 * (`toResult`'s card_present last4 extraction, the reader-poll loop,
 * overcapture eligibility) stays where it is — only the truly generic
 * pieces (headers, form-encoding, post/get, generic error mapping) live
 * here.
 */
export class StripeRestClient {
  private baseUrl = "https://api.stripe.com/v1";

  constructor(private http: HttpClient, private secretKey: string) {}

  /**
   * Stripe's Idempotency-Key ties one key to one specific request (the
   * request signature must match on a replay, including which endpoint
   * it was first used against) — verified 2026-09-01 against a live
   * sandbox, where reusing the same key across several distinct Stripe
   * calls got rejected outright. So it's only ever passed to a POST that
   * genuinely needs dedup on retry, each with its own derived key; GETs
   * (status polling) don't mutate anything and don't take one at all.
   */
  private headers(idempotencyKey?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    };
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    return headers;
  }

  /** Stripe's form-encoding, including bracket notation for nested fields (e.g. amount_details[tip][amount]). */
  encodeForm(fields: Record<string, string | number | boolean | undefined>): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) params.append(key, String(value));
    }
    return params.toString();
  }

  async post(path: string, body: string, idempotencyKey: string): Promise<StripeCallResult> {
    const res = await this.http(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: this.headers(idempotencyKey),
      body,
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  async get(path: string): Promise<StripeCallResult> {
    const res = await this.http(`${this.baseUrl}${path}`, {
      method: "GET",
      headers: this.headers(),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  errorResult(status: number, json: Record<string, unknown>): PaymentResult {
    const error = json.error as { message?: string } | undefined;
    return { success: false, declineReason: error?.message ?? `Stripe API error (${status})`, raw: json };
  }
}
