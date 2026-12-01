// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import type {
  AuthRequest,
  CaptureRequest,
  PaymentAdapter,
  PaymentResult,
  RefundRequest,
  TerminalStatus,
  TipRequest,
} from "../PaymentAdapter.js";

/**
 * Digital-wallet checkout stub for the guest mobile portal (Apple Pay /
 * Google Pay / Stripe PaymentRequest pattern): the guest's browser/OS
 * wallet returns an opaque payment-method token directly to us — we never
 * see or process a raw card number. Kept as its own adapter (registered
 * under provider id "WEB_WALLET") rather than reusing MockAdapter so
 * guest checkout stays architecturally distinct from the physical
 * terminal drivers even when both happen to be running in "no real
 * processor wired up yet" mode.
 */
type ScriptedOutcome = "approve" | "decline";

export class WebWalletAdapter implements PaymentAdapter {
  private authorized = new Map<string, PaymentResult>();
  private scriptedPreAuthOutcome: ScriptedOutcome = "approve";

  async initialize(_config: Record<string, unknown>): Promise<void> {}

  /** Test hook: script the outcome of the next *new* (non-replayed) preAuthorize call. */
  scriptNextPreAuth(outcome: ScriptedOutcome): void {
    this.scriptedPreAuthOutcome = outcome;
  }

  async preAuthorize(params: AuthRequest): Promise<PaymentResult> {
    const cached = this.authorized.get(params.idempotencyKey);
    if (cached) return cached;

    const outcome = this.scriptedPreAuthOutcome;
    this.scriptedPreAuthOutcome = "approve";

    const result: PaymentResult =
      outcome === "decline"
        ? { success: false, declineReason: "Wallet declined the charge (simulated)" }
        : {
            success: true,
            providerTransactionId: `wallet_tok_${randomUUID()}`,
            cardLastFour: String(1000 + Math.floor(Math.random() * 9000)),
            raw: { walletProvider: true, amount: params.amount },
          };
    this.authorized.set(params.idempotencyKey, result);
    return result;
  }

  async capture(params: CaptureRequest): Promise<PaymentResult> {
    return {
      success: true,
      providerTransactionId: params.providerTransactionId,
      raw: { walletProvider: true, captured: true },
    };
  }

  async refund(params: RefundRequest): Promise<PaymentResult> {
    return {
      success: true,
      providerTransactionId: params.providerTransactionId,
      raw: { walletProvider: true, refunded: true, amount: params.amount },
    };
  }

  async adjustTip(params: TipRequest): Promise<PaymentResult> {
    return {
      success: true,
      providerTransactionId: params.providerTransactionId,
      raw: { walletProvider: true, tipAmount: params.tipAmount },
    };
  }

  // The guest wallet flow never saves a card for later — every checkout
  // through it is already a fresh, guest-driven payment.
  async chargeSavedPaymentMethod(): Promise<PaymentResult> {
    return { success: false, declineReason: "Charging a saved card is not supported by this payment provider." };
  }

  async getStatus(): Promise<TerminalStatus> {
    return { online: true };
  }
}
