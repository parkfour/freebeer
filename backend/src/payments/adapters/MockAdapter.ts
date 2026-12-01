// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import type {
  AuthRequest,
  CaptureRequest,
  PaymentAdapter,
  PaymentResult,
  RefundRequest,
  SavedChargeRequest,
  TerminalStatus,
  TipRequest,
} from "../PaymentAdapter.js";

type ScriptedOutcome = "approve" | "decline";

/**
 * In-memory adapter for tests and hardware/credential-free local dev. Its
 * per-idempotency-key result caching is the important part: it mimics how
 * a *real* processor's idempotency support behaves (Stripe's
 * `Idempotency-Key` header, Square's `idempotency_key` field) — a repeated
 * call with a key it has already seen returns the original result instead
 * of performing the action again. That is what the "network timeout"
 * class of test in PaymentTransactionService.test.ts relies on: even if
 * *our* database never recorded a first attempt's outcome (simulating a
 * crash before that write), retrying against the same processor with the
 * same key still can't double-charge, because the processor itself
 * deduplicates it.
 */
export class MockAdapter implements PaymentAdapter {
  private preAuthCache = new Map<string, PaymentResult>();
  private captureCache = new Map<string, PaymentResult>();
  private refundCache = new Map<string, PaymentResult>();
  private tipCache = new Map<string, PaymentResult>();
  private savedChargeCache = new Map<string, PaymentResult>();
  private authorizedTransactions = new Set<string>();
  /** Cards "saved" via preAuthorize({ saveCardForLaterUse: true }) — chargeSavedPaymentMethod only succeeds against one of these. */
  private savedPaymentMethods = new Set<string>();

  private scriptedPreAuthOutcome: ScriptedOutcome = "approve";
  private scriptedCaptureOutcome: ScriptedOutcome = "approve";

  /** Count of pre-authorizations actually performed (excludes idempotent replays). */
  distinctPreAuthCount = 0;
  /** Count of captures actually performed (excludes idempotent replays). */
  distinctCaptureCount = 0;
  /** Count of refunds actually performed (excludes idempotent replays). */
  distinctRefundCount = 0;
  /** Count of tip adjustments actually performed (excludes idempotent replays). */
  distinctTipAdjustCount = 0;
  /** Count of saved-card charges actually performed (excludes idempotent replays). */
  distinctSavedChargeCount = 0;

  async initialize(_config: Record<string, unknown>): Promise<void> {
    // No credentials, no connection to establish — nothing to do.
  }

  /** Test hook: script the outcome of the next *new* (non-replayed) preAuthorize call. */
  scriptNextPreAuth(outcome: ScriptedOutcome): void {
    this.scriptedPreAuthOutcome = outcome;
  }

  /** Test hook: script the outcome of the next *new* (non-replayed) capture call. */
  scriptNextCapture(outcome: ScriptedOutcome): void {
    this.scriptedCaptureOutcome = outcome;
  }

  async preAuthorize(params: AuthRequest): Promise<PaymentResult> {
    const cached = this.preAuthCache.get(params.idempotencyKey);
    if (cached) return cached;

    this.distinctPreAuthCount++;

    const forceDecline = params.metadata?.forceDecline === true;
    const outcome = forceDecline ? "decline" : this.scriptedPreAuthOutcome;
    this.scriptedPreAuthOutcome = "approve";

    let result: PaymentResult =
      outcome === "decline"
        ? { success: false, declineReason: "Card declined by issuer (simulated)" }
        : {
            success: true,
            providerTransactionId: `mock_pi_${randomUUID()}`,
            cardLastFour: String(1000 + Math.floor(Math.random() * 9000)),
            raw: { mock: true, amount: params.amount },
          };

    if (result.success && result.providerTransactionId) {
      this.authorizedTransactions.add(result.providerTransactionId);
      if (params.saveCardForLaterUse) {
        const savedPaymentMethodId = `mock_pm_${randomUUID()}`;
        this.savedPaymentMethods.add(savedPaymentMethodId);
        result = { ...result, providerCustomerId: `mock_cus_${randomUUID()}`, savedPaymentMethodId };
      }
    }
    this.preAuthCache.set(params.idempotencyKey, result);
    return result;
  }

  async capture(params: CaptureRequest): Promise<PaymentResult> {
    const cached = this.captureCache.get(params.idempotencyKey);
    if (cached) return cached;

    this.distinctCaptureCount++;

    let result: PaymentResult;
    if (!this.authorizedTransactions.has(params.providerTransactionId)) {
      result = { success: false, declineReason: "Unknown or already-resolved providerTransactionId" };
    } else {
      const outcome = this.scriptedCaptureOutcome;
      this.scriptedCaptureOutcome = "approve";
      result =
        outcome === "decline"
          ? { success: false, declineReason: "Capture failed at processor (simulated)" }
          : {
              success: true,
              providerTransactionId: params.providerTransactionId,
              raw: { mock: true, captured: true, amountToCapture: params.amountToCapture },
            };
    }

    this.captureCache.set(params.idempotencyKey, result);
    return result;
  }

  async refund(params: RefundRequest): Promise<PaymentResult> {
    const cached = this.refundCache.get(params.idempotencyKey);
    if (cached) return cached;

    this.distinctRefundCount++;
    const result: PaymentResult = {
      success: true,
      providerTransactionId: params.providerTransactionId,
      raw: { mock: true, refunded: true, amount: params.amount, reason: params.reason },
    };
    this.refundCache.set(params.idempotencyKey, result);
    return result;
  }

  async adjustTip(params: TipRequest): Promise<PaymentResult> {
    const cached = this.tipCache.get(params.idempotencyKey);
    if (cached) return cached;

    this.distinctTipAdjustCount++;
    const result: PaymentResult = {
      success: true,
      providerTransactionId: params.providerTransactionId,
      raw: { mock: true, tipAdjusted: true, tipAmount: params.tipAmount },
    };
    this.tipCache.set(params.idempotencyKey, result);
    return result;
  }

  async chargeSavedPaymentMethod(params: SavedChargeRequest): Promise<PaymentResult> {
    const cached = this.savedChargeCache.get(params.idempotencyKey);
    if (cached) return cached;

    this.distinctSavedChargeCount++;
    const result: PaymentResult = this.savedPaymentMethods.has(params.savedPaymentMethodId)
      ? {
          success: true,
          providerTransactionId: `mock_pi_${randomUUID()}`,
          raw: { mock: true, savedCharge: true, amount: params.amount },
        }
      : { success: false, declineReason: "Unknown savedPaymentMethodId (simulated)" };

    this.savedChargeCache.set(params.idempotencyKey, result);
    return result;
  }

  async getStatus(): Promise<TerminalStatus> {
    return { online: true };
  }
}
