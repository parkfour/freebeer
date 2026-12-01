// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  AuthRequest,
  CaptureRequest,
  PaymentAdapter,
  PaymentResult,
  RefundRequest,
  SavedChargeRequest,
  TerminalStatus,
} from "../PaymentAdapter.js";
import type { HttpClient } from "./GenericRESTAdapter.js";
import { StripeRestClient } from "../stripeRest.js";

/**
 * Real Stripe Terminal integration via the PaymentIntents API — as opposed
 * to this project's earlier StripeLocalTerminal driver (removed in this
 * version), which was only a *pattern* for a raw LAN protocol and never
 * actually called Stripe's API. This one does: it builds the real
 * documented request shapes (form-urlencoded bodies — Stripe's REST API
 * does not accept JSON — with the `Idempotency-Key` header Stripe's API
 * itself deduplicates on) via an injectable HttpClient, which is what
 * makes it testable without live credentials.
 *
 * Verified 2026-09-01 against a live Stripe sandbox: a `card_present`
 * PaymentIntent CANNOT be confirmed directly (unlike a regular `card`
 * PaymentIntent) — Stripe rejects `confirm: true` with no payment_method
 * attached. The only way to attach one is via a Terminal reader (real or
 * simulated) collecting the card, so this adapter always requires a
 * reader: `params.metadata?.readerId`, falling back to `config.readerId`
 * (a single default reader — reasonable for a one-taproom deployment).
 * With neither set, preAuthorize fails cleanly rather than attempting a
 * request Stripe would reject anyway.
 *
 * Reader collection is inherently asynchronous — a real customer takes
 * real seconds to tap/insert a card — so after dispatching to the reader
 * this polls the reader's `action` until it resolves, since every caller
 * in this codebase expects preAuthorize to resolve to a final outcome,
 * not a "pending, check back later" status.
 *
 * `AuthRequest.saveCardForLaterUse` (checked by whatever captured the
 * guest's consent, before this is ever called) requests a reusable card —
 * a Stripe Customer + `setup_future_usage=off_session` on the create call,
 * `allow_redisplay` on the reader dispatch — surfaced as
 * `providerCustomerId`/`savedPaymentMethodId` on a successful result only
 * when Stripe actually returns a `generated_card` (not every payment
 * produces one). `chargeSavedPaymentMethod` charges it later as a
 * brand-new, separate online PaymentIntent — Stripe's only documented way
 * to add money after a card_present charge has already settled; there is
 * no "adjust an existing charge" mechanism (`adjustTip` says so plainly).
 * See https://docs.stripe.com/terminal/features/saving-payment-details/save-after-payment.
 *
 * Caveat, stated plainly: preAuthorize's reader-dispatch path and
 * capture's overcapture-tip path have been exercised against a live
 * account; the saved-card/late-charge path has been verified against
 * Stripe's documentation but not yet run live end-to-end.
 */
export class StripeTerminalAdapter implements PaymentAdapter {
  private client: StripeRestClient | null = null;
  private defaultReaderId: string | null = null;

  /** pollIntervalMs/pollTimeoutMs are overridable so tests don't actually wait on real timers. */
  constructor(private http: HttpClient, private pollIntervalMs = 1000, private pollTimeoutMs = 90_000) {}

  async initialize(config: Record<string, unknown>): Promise<void> {
    const secretKey = config.secretKey;
    if (typeof secretKey !== "string" || !secretKey) {
      throw new Error("StripeTerminalAdapter config requires a string 'secretKey'.");
    }
    this.client = new StripeRestClient(this.http, secretKey);
    if (typeof config.readerId === "string" && config.readerId) {
      this.defaultReaderId = config.readerId;
    }
  }

  private requireClient(): StripeRestClient {
    if (!this.client) {
      throw new Error("StripeTerminalAdapter used before initialize() was called with a config.");
    }
    return this.client;
  }

  private encodeForm(fields: Record<string, string | number | boolean | undefined>): string {
    return this.requireClient().encodeForm(fields);
  }

  private post(path: string, body: string, idempotencyKey: string) {
    return this.requireClient().post(path, body, idempotencyKey);
  }

  private get(path: string) {
    return this.requireClient().get(path);
  }

  private errorResult(status: number, json: Record<string, unknown>): PaymentResult {
    return this.requireClient().errorResult(status, json);
  }

  private toResult(status: number, json: Record<string, unknown>): PaymentResult {
    if (status < 200 || status >= 300) {
      const error = json.error as { message?: string } | undefined;
      return { success: false, declineReason: error?.message ?? "Stripe API error", raw: json };
    }

    const intentStatus = json.status as string | undefined;
    const success = intentStatus === "requires_capture" || intentStatus === "succeeded";

    if (!success) {
      const lastError = json.last_payment_error as { message?: string } | undefined;
      return { success: false, declineReason: lastError?.message ?? `Unexpected status: ${intentStatus}`, raw: json };
    }

    const charges = json.charges as { data?: Array<{ payment_method_details?: { card_present?: { last4?: string } } }> } | undefined;
    const cardLastFour = charges?.data?.[0]?.payment_method_details?.card_present?.last4;

    return {
      success: true,
      providerTransactionId: json.id as string,
      cardLastFour,
      raw: json,
    };
  }

  async preAuthorize(params: AuthRequest): Promise<PaymentResult> {
    // Requesting a reusable card requires a Stripe Customer to attach it
    // to — created upfront so its id can go on the PaymentIntent create
    // call below. Per Stripe's docs, some payments (digital wallets,
    // single-branded Interac/eftpos/girocard) never produce a
    // generated_card even when this is requested — that's checked for
    // explicitly after the reader collects the card, not assumed here.
    let providerCustomerId: string | undefined;
    if (params.saveCardForLaterUse) {
      const { status: custStatus, json: custJson } = await this.post(
        "/customers",
        this.encodeForm({}),
        `${params.idempotencyKey}:customer`
      );
      if (custStatus < 200 || custStatus >= 300) {
        return this.errorResult(custStatus, custJson);
      }
      providerCustomerId = custJson.id as string;
    }

    // A card_present PaymentIntent can't be confirmed directly (no
    // payment_method to attach yet, unlike a regular `card` intent) — so
    // this is deliberately NOT confirm:true. It's confirmed by a reader
    // collecting the card, below.
    const createBody = this.encodeForm({
      amount: Math.round(params.amount * 100),
      currency: "usd",
      "payment_method_types[]": "card_present",
      capture_method: "manual",
      customer: providerCustomerId,
      // Requests a reusable card_present -> card PaymentMethod (the
      // "generated_card") on this PaymentIntent's Charge — see
      // https://docs.stripe.com/terminal/features/saving-payment-details/save-after-payment.
      setup_future_usage: providerCustomerId ? "off_session" : undefined,
    });
    const { status: createStatus, json: createJson } = await this.post(
      "/payment_intents",
      createBody,
      `${params.idempotencyKey}:create`
    );
    if (createStatus < 200 || createStatus >= 300) {
      return this.errorResult(createStatus, createJson);
    }
    const paymentIntentId = createJson.id as string;

    const readerId = (params.metadata?.readerId as string | undefined) ?? this.defaultReaderId ?? undefined;
    if (!readerId) {
      return {
        success: false,
        declineReason: "No Terminal reader configured to collect the card (set metadata.readerId or config.readerId).",
        raw: createJson,
      };
    }

    const dispatchBody = this.encodeForm({
      payment_intent: paymentIntentId,
      // Required alongside setup_future_usage — indicates the guest
      // consented, at the time of this payment, to their card being
      // saved/shown again later (see the consent checkbox this adapter's
      // caller must have already collected before requesting this).
      "process_config[allow_redisplay]": providerCustomerId ? "always" : undefined,
    });
    const { status: dispatchStatus, json: dispatchJson } = await this.post(
      `/terminal/readers/${readerId}/process_payment_intent`,
      dispatchBody,
      `${params.idempotencyKey}:dispatch`
    );
    if (dispatchStatus < 200 || dispatchStatus >= 300) {
      return this.errorResult(dispatchStatus, dispatchJson);
    }

    // A simulated reader (Stripe test mode only) has nobody to tap a card on
    // it, so present Stripe's test card for it, or a test checkout would
    // wait out the whole poll. Never reached with live keys: Stripe has no
    // simulated readers there.
    if (String(dispatchJson.device_type ?? "").startsWith("simulated_")) {
      await this.post(`/test_helpers/terminal/readers/${readerId}/present_payment_method`, "", `${params.idempotencyKey}:present`);
    }

    return this.pollReaderAction(readerId, paymentIntentId, providerCustomerId);
  }

  /**
   * process_payment_intent only starts the reader waiting for a card — the
   * actual tap/insert happens on the reader's own clock. Polls the reader's
   * `action` field until it leaves "in_progress", then fetches the
   * PaymentIntent's final state. See the class doc comment for why this
   * poll exists at all rather than returning the in-progress state as-is.
   */
  private async pollReaderAction(readerId: string, paymentIntentId: string, providerCustomerId?: string): Promise<PaymentResult> {
    const deadline = Date.now() + this.pollTimeoutMs;
    for (;;) {
      const { status, json } = await this.get(`/terminal/readers/${readerId}`);
      if (status < 200 || status >= 300) {
        return this.errorResult(status, json);
      }
      const action = json.action as { status?: string; failure_message?: string } | undefined;
      if (action?.status === "succeeded") {
        // expand latest_charge only when a saved card was actually
        // requested — it's the one place generated_card can be read from.
        const query = providerCustomerId ? `?${new URLSearchParams({ "expand[]": "latest_charge" }).toString()}` : "";
        const { status: piStatus, json: piJson } = await this.get(`/payment_intents/${paymentIntentId}${query}`);
        const result = this.toResult(piStatus, piJson);
        if (result.success && providerCustomerId) {
          const charge = piJson.latest_charge as
            | { payment_method_details?: { card_present?: { generated_card?: string } } }
            | undefined;
          const savedPaymentMethodId = charge?.payment_method_details?.card_present?.generated_card;
          // Per Stripe's docs, not every payment produces a generated_card
          // (digital wallets, some card brands) even when requested — only
          // attach both fields together when one actually came back.
          if (savedPaymentMethodId) {
            return { ...result, providerCustomerId, savedPaymentMethodId };
          }
        }
        return result;
      }
      if (action?.status === "failed") {
        return { success: false, declineReason: action.failure_message ?? "The reader could not collect a card.", raw: json };
      }
      if (Date.now() >= deadline) {
        return { success: false, declineReason: "Timed out waiting for the reader to collect a card.", raw: json };
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
  }

  /**
   * When amountToCapture exceeds what was originally authorized (checkoutTab
   * baking a tip into the capture — see paymentService.ts), Stripe requires
   * the specific charge to support "overcapture". Verified 2026-09-01
   * against a live sandbox: a simulated-reader charge reported
   * `overcapture_supported: false` and a bigger capture was flatly
   * rejected — so this checks first, rather than letting a tip that can't
   * be collected fail with a raw Stripe error AFTER already committing to
   * a capture (which would otherwise mark the tab paid with the wrong
   * amount, or fail confusingly).
   */
  async capture(params: CaptureRequest): Promise<PaymentResult> {
    const requestedCents = params.amountToCapture !== undefined ? Math.round(params.amountToCapture * 100) : undefined;

    if (requestedCents !== undefined) {
      const query = new URLSearchParams({ "expand[]": "latest_charge" }).toString();
      const { status: getStatus, json: getJson } = await this.get(`/payment_intents/${params.providerTransactionId}?${query}`);
      if (getStatus < 200 || getStatus >= 300) {
        return this.errorResult(getStatus, getJson);
      }
      const originalAmount = getJson.amount as number | undefined;
      if (typeof originalAmount === "number" && requestedCents > originalAmount) {
        const charge = getJson.latest_charge as
          | { payment_method_details?: { card_present?: { overcapture_supported?: boolean } } }
          | undefined;
        if (!charge?.payment_method_details?.card_present?.overcapture_supported) {
          return {
            success: false,
            declineReason: "This card doesn't support adding a tip after authorization (overcapture not supported for this charge).",
            raw: getJson,
          };
        }
      }
    }

    const body = this.encodeForm({ amount_to_capture: requestedCents });
    const { status, json } = await this.post(`/payment_intents/${params.providerTransactionId}/capture`, body, params.idempotencyKey);
    return this.toResult(status, json);
  }

  async refund(params: RefundRequest): Promise<PaymentResult> {
    const body = this.encodeForm({
      payment_intent: params.providerTransactionId,
      amount: params.amount !== undefined ? Math.round(params.amount * 100) : undefined,
      reason: params.reason,
    });
    const { status, json } = await this.post("/refunds", body, params.idempotencyKey);
    if (status < 200 || status >= 300) {
      const error = json.error as { message?: string } | undefined;
      return { success: false, declineReason: error?.message ?? "Stripe API error", raw: json };
    }
    return { success: json.status === "succeeded", providerTransactionId: params.providerTransactionId, raw: json };
  }

  // Verified 2026-09-01 against a live sandbox: `amount_details[tip][amount]`
  // on a PaymentIntent update is rejected outright ("unknown parameter"),
  // regardless of the intent's state — Stripe has no "adjust the amount
  // on an existing card_present charge" mechanism at all. The only
  // documented path to add money after a charge has settled is a
  // brand-new charge against a saved card — see chargeSavedPaymentMethod.
  async adjustTip(): Promise<PaymentResult> {
    return {
      success: false,
      declineReason:
        "Stripe doesn't support adjusting the amount on an existing card_present charge — use chargeSavedPaymentMethod for a transaction that saved a card at checkout instead.",
    };
  }

  /**
   * Charges a card saved from an earlier preAuthorize({ saveCardForLaterUse:
   * true }) call — e.g. a late tip. This is a normal online/card-not-present
   * PaymentIntent (no reader involved at all, no payment_method_types
   * override): the saved payment_method is attached and confirmed directly,
   * per https://docs.stripe.com/terminal/features/saving-payment-details/save-after-payment.
   */
  async chargeSavedPaymentMethod(params: SavedChargeRequest): Promise<PaymentResult> {
    const body = this.encodeForm({
      amount: Math.round(params.amount * 100),
      currency: "usd",
      customer: params.providerCustomerId,
      payment_method: params.savedPaymentMethodId,
      off_session: true,
      confirm: true,
    });
    const { status, json } = await this.post("/payment_intents", body, params.idempotencyKey);
    return this.toResult(status, json);
  }

  async getStatus(): Promise<TerminalStatus> {
    return { online: Boolean(this.client) };
  }
}
