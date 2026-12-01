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
import type { HttpClient } from "./GenericRESTAdapter.js";

export const SQUARE_VERSION = "2024-01-18";
export const SQUARE_PRODUCTION_BASE_URL = "https://connect.squareup.com/v2";
// Verified 2026-09-01: sandbox is a genuinely separate host, not just a
// different token against the same URL — a sandbox access token against
// SQUARE_PRODUCTION_BASE_URL returns UNAUTHORIZED outright, not a scoped/sandboxed
// response. Square's own docs are explicit that credentials from one
// environment are simply not valid against the other's URL at all.
export const SQUARE_SANDBOX_BASE_URL = "https://connect.squareupsandbox.com/v2";

/**
 * Real Square Terminal integration via the Terminal Checkouts / Payments
 * APIs, using an injectable HttpClient (same pattern as the other
 * adapters) so it's testable without live credentials.
 *
 * Verified 2026-09-01 against a live Square sandbox — three real bugs
 * found and fixed by actually running this, not just reading docs:
 *   - The endpoint is `/v2/terminals/checkouts` (plural "terminals") —
 *     this adapter used `/v2/terminal/checkouts` (singular), which
 *     doesn't exist at all (a real, distinct 404, "Resource not found",
 *     not a validation error).
 *   - `payment_type: "DIRECT"` is not a valid enum value for
 *     `checkout.payment_type` — removed; omitting the field lets Square
 *     default to `CARD_PRESENT`, which is what a Terminal checkout is.
 *   - A Terminal Checkout does NOT complete synchronously in the create
 *     response — it comes back PENDING and only reaches
 *     COMPLETED/CANCELED asynchronously (a real terminal takes real
 *     seconds; even the sandbox's auto-completing simulated devices need
 *     a moment), so preAuthorize polls GetTerminalCheckout until it
 *     resolves — the same pattern StripeTerminalAdapter uses for its
 *     reader.
 *   - By default the underlying Payment auto-captures the instant the
 *     checkout completes (`payment_options.autocomplete` defaults to
 *     true) — confirmed live: the Payment's own status went straight to
 *     COMPLETED/CAPTURED, making capture() below a no-op against money
 *     already captured. Explicitly requesting
 *     `payment_options: { autocomplete: false }` gets the real
 *     preauth/capture split this codebase's payment engine expects —
 *     confirmed live: the Payment stays APPROVED/AUTHORIZED until
 *     capture()'s own `/payments/{id}/complete` call.
 *
 * refund and adjustTip were also verified live — refund needed no changes;
 * adjustTip had two more bugs of the same kind (see its own doc comment):
 * wrong HTTP method and a missing required field. Unlike Stripe, Square
 * does not use an `Idempotency-Key` HTTP header at all — every mutating
 * call's key goes in the JSON body as `idempotency_key` instead.
 *
 * One real gap this live testing surfaced and IS now handled, but not via
 * adjustTip: it only succeeds while a payment is still APPROVED
 * (pre-capture) — once COMPLETED it's rejected outright, the opposite of
 * when checkoutTab (paymentService.ts) calls the generic adjustTip for
 * every other provider. So a checkout-time tip (amountToCapture on
 * capture(), baked in generically for every provider) goes through its
 * own tip-then-complete sequence inside capture() below instead — see
 * that method's doc comment. adjustTip itself remains what it always
 * was: a genuine post-capture adjustment, which Square's API supports for
 * providers whose ledger calls it in that order (unlike Stripe, which
 * has no such mechanism at all for card_present).
 */
export class SquareTerminalAdapter implements PaymentAdapter {
  private accessToken: string | null = null;
  private deviceId: string | null = null;
  private baseUrl = SQUARE_PRODUCTION_BASE_URL;

  /** pollIntervalMs/pollTimeoutMs are overridable so tests don't actually wait on real timers. */
  constructor(private http: HttpClient, private pollIntervalMs = 1000, private pollTimeoutMs = 90_000) {}

  async initialize(config: Record<string, unknown>): Promise<void> {
    const accessToken = config.accessToken;
    const deviceId = config.deviceId;
    if (typeof accessToken !== "string" || !accessToken) {
      throw new Error("SquareTerminalAdapter config requires a string 'accessToken'.");
    }
    if (typeof deviceId !== "string" || !deviceId) {
      throw new Error("SquareTerminalAdapter config requires a string 'deviceId' (the Terminal device to charge on).");
    }
    this.accessToken = accessToken;
    this.deviceId = deviceId;
    this.baseUrl = config.environment === "sandbox" ? SQUARE_SANDBOX_BASE_URL : SQUARE_PRODUCTION_BASE_URL;
  }

  private requireInitialized(): { accessToken: string; deviceId: string } {
    if (!this.accessToken || !this.deviceId) {
      throw new Error("SquareTerminalAdapter used before initialize() was called with a config.");
    }
    return { accessToken: this.accessToken, deviceId: this.deviceId };
  }

  private headers(): Record<string, string> {
    const { accessToken } = this.requireInitialized();
    return {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      "Square-Version": SQUARE_VERSION,
    };
  }

  private async request(method: string, path: string, body?: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
    const res = await this.http(`${this.baseUrl}${path}`, {
      method,
      headers: this.headers(),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  private failureFromErrorEnvelope(status: number, json: Record<string, unknown>): PaymentResult {
    const errors = json.errors as Array<{ detail?: string }> | undefined;
    return { success: false, declineReason: errors?.[0]?.detail ?? `Square API error (HTTP ${status})`, raw: json };
  }

  async preAuthorize(params: AuthRequest): Promise<PaymentResult> {
    const { deviceId } = this.requireInitialized();
    const { status, json } = await this.request("POST", "/terminals/checkouts", {
      idempotency_key: params.idempotencyKey,
      checkout: {
        amount_money: { amount: Math.round(params.amount * 100), currency: "USD" },
        device_options: { device_id: (params.metadata?.deviceId as string | undefined) ?? deviceId },
        // Requests true delayed capture — without this, Square captures
        // the payment the instant the checkout completes, and this
        // codebase's later capture() call would be a no-op against money
        // already captured.
        payment_options: { autocomplete: false },
      },
    });

    if (status < 200 || status >= 300) return this.failureFromErrorEnvelope(status, json);

    const checkoutId = (json.checkout as { id?: string } | undefined)?.id;
    if (!checkoutId) {
      return { success: false, declineReason: "Square did not return a checkout id.", raw: json };
    }
    return this.pollCheckout(checkoutId);
  }

  /**
   * CreateTerminalCheckout only starts the checkout — the terminal (real
   * or, in Sandbox, an auto-completing simulated device) resolves it
   * asynchronously, not in the create response. Polls GetTerminalCheckout
   * until it leaves PENDING/IN_PROGRESS, since every caller in this
   * codebase expects preAuthorize to resolve to a final outcome.
   */
  private async pollCheckout(checkoutId: string): Promise<PaymentResult> {
    const deadline = Date.now() + this.pollTimeoutMs;
    for (;;) {
      const { status, json } = await this.request("GET", `/terminals/checkouts/${checkoutId}`);
      if (status < 200 || status >= 300) return this.failureFromErrorEnvelope(status, json);

      const checkout = json.checkout as { status?: string; payment_ids?: string[]; cancel_reason?: string } | undefined;
      if (checkout?.status === "COMPLETED") {
        return { success: true, providerTransactionId: checkout.payment_ids?.[0] ?? checkoutId, raw: json };
      }
      if (checkout?.status === "CANCELED") {
        return { success: false, declineReason: checkout.cancel_reason ?? "The Terminal checkout was canceled.", raw: json };
      }
      if (Date.now() >= deadline) {
        return { success: false, declineReason: "Timed out waiting for the Terminal checkout to complete.", raw: json };
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
  }

  /**
   * When amountToCapture exceeds the original authorization (checkoutTab
   * baking a tip into the capture — see paymentService.ts), Square has no
   * "capture for more than authorized" concept the way Stripe's
   * overcapture does. Verified live 2026-09-01: the correct sequence is
   * to set tip_money via UpdatePayment WHILE the payment is still
   * APPROVED (a request identical to adjustTip's, except that adjustTip
   * itself only gets called post-capture elsewhere in this codebase,
   * which is exactly why Square needs its own path here rather than
   * reusing that method) — complete() then captures amount_money +
   * tip_money together (confirmed live: total_money reflected both).
   * Fetches the current payment first to know the original amount_money,
   * since that's the only way to derive the tip portion of
   * amountToCapture.
   */
  async capture(params: CaptureRequest): Promise<PaymentResult> {
    if (params.amountToCapture !== undefined) {
      const { status: getStatus, json: getJson } = await this.request("GET", `/payments/${params.providerTransactionId}`);
      if (getStatus < 200 || getStatus >= 300) return this.failureFromErrorEnvelope(getStatus, getJson);

      const originalAmount = (getJson.payment as { amount_money?: { amount?: number } } | undefined)?.amount_money?.amount;
      const requestedCents = Math.round(params.amountToCapture * 100);
      if (typeof originalAmount === "number" && requestedCents > originalAmount) {
        const { status: tipStatus, json: tipJson } = await this.request("PUT", `/payments/${params.providerTransactionId}`, {
          idempotency_key: `${params.idempotencyKey}:tip`,
          payment: { tip_money: { amount: requestedCents - originalAmount, currency: "USD" } },
        });
        if (tipStatus < 200 || tipStatus >= 300) return this.failureFromErrorEnvelope(tipStatus, tipJson);
      }
    }

    const { status, json } = await this.request("POST", `/payments/${params.providerTransactionId}/complete`);
    if (status < 200 || status >= 300) return this.failureFromErrorEnvelope(status, json);

    const payment = json.payment as { id?: string; status?: string } | undefined;
    return { success: payment?.status === "COMPLETED", providerTransactionId: payment?.id, raw: json };
  }

  async refund(params: RefundRequest): Promise<PaymentResult> {
    const { status, json } = await this.request("POST", "/refunds", {
      idempotency_key: params.idempotencyKey,
      payment_id: params.providerTransactionId,
      amount_money: params.amount !== undefined ? { amount: Math.round(params.amount * 100), currency: "USD" } : undefined,
      reason: params.reason,
    });
    if (status < 200 || status >= 300) return this.failureFromErrorEnvelope(status, json);

    const refund = json.refund as { id?: string; status?: string } | undefined;
    return { success: refund?.status === "COMPLETED" || refund?.status === "PENDING", providerTransactionId: params.providerTransactionId, raw: json };
  }

  /**
   * Verified 2026-09-01 against a live sandbox: UpdatePayment is a PUT,
   * not a POST (POST returns a plain "Resource not found"), and requires
   * idempotency_key in the body (missing it is a 400, "Field must not be
   * blank") — neither of which this adapter was doing.
   *
   * Also confirmed live, and worth flagging plainly: this only succeeds
   * while the payment is still APPROVED — once COMPLETED (captured), the
   * exact same request is rejected ("is in state COMPLETED, which is
   * invalid for the requested operation"). So for Square, a tip has to be
   * set BEFORE capture, not baked into the capture call the way
   * checkoutTab does generically today (amountToCapture is simply never
   * read by capture() below) — a real mismatch this codebase's payment
   * engine doesn't yet account for per-provider.
   */
  async adjustTip(params: TipRequest): Promise<PaymentResult> {
    const { status, json } = await this.request("PUT", `/payments/${params.providerTransactionId}`, {
      idempotency_key: params.idempotencyKey,
      payment: { tip_money: { amount: Math.round(params.tipAmount * 100), currency: "USD" } },
    });
    if (status < 200 || status >= 300) return this.failureFromErrorEnvelope(status, json);

    const payment = json.payment as { id?: string; status?: string } | undefined;
    return { success: true, providerTransactionId: payment?.id, raw: json };
  }

  // Square has its own real mechanism for charging a saved card (Cards
  // API + a Customer's stored card-on-file), but it hasn't been verified
  // against a live account — unlike Stripe's generated_card path, which
  // was researched and live-tested. Failing cleanly here rather than
  // guessing at request shapes this codebase has never actually run.
  async chargeSavedPaymentMethod(): Promise<PaymentResult> {
    return { success: false, declineReason: "Charging a saved card is not supported by this payment provider." };
  }

  async getStatus(): Promise<TerminalStatus> {
    return { online: Boolean(this.accessToken) };
  }
}
