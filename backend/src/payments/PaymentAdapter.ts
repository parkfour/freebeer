// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Universal payment adapter interface. Every processor integration
 * (Stripe Terminal, Square Terminal, a legacy REST gateway, the in-memory
 * mock used for tests/hardware-free dev) implements this same shape, so
 * the rest of the system — PaymentRegistry, PaymentTransactionService,
 * the API routes — never needs to know which processor is actually behind
 * a given tab's payment.
 *
 * Idempotency is a first-class parameter on every mutating method, not an
 * afterthought: each adapter is responsible for forwarding `idempotencyKey`
 * to the underlying processor's own idempotency mechanism (Stripe:
 * `Idempotency-Key` header; Square: `idempotency_key` body field; a
 * GenericRESTAdapter: wherever its field-mapping config says to put it).
 * That is what actually prevents a duplicate charge when *our* retry logic
 * re-calls an adapter after losing track of a first attempt's outcome (see
 * PaymentTransactionService.ts and the "network timeout" test suite) — our
 * own database-level idempotency_key uniqueness prevents duplicate ledger
 * rows, but only the processor's own idempotency support can prevent a
 * duplicate charge when the *first* attempt's result was never recorded at
 * all (e.g. a crash between "processor said yes" and "we saved that").
 */
export interface PaymentAdapter {
  /** One-time setup from this adapter's config block (API keys, base URLs, field mappings, etc.). */
  initialize(config: Record<string, unknown>): Promise<void>;

  preAuthorize(params: AuthRequest): Promise<PaymentResult>;
  capture(params: CaptureRequest): Promise<PaymentResult>;
  refund(params: RefundRequest): Promise<PaymentResult>;
  adjustTip(params: TipRequest): Promise<PaymentResult>;
  /**
   * Charges a card saved from an earlier transaction (see
   * AuthRequest.saveCardForLaterUse / PaymentResult.savedPaymentMethodId)
   * as a brand-new, separate transaction — e.g. a guest asks to add a tip
   * after their tab already closed. Not every provider supports saving/
   * reusing a card this way; adapters that don't should return
   * `{ success: false, declineReason: "..." }` rather than throw.
   */
  chargeSavedPaymentMethod(params: SavedChargeRequest): Promise<PaymentResult>;

  getStatus(): Promise<TerminalStatus>;
}

export interface AuthRequest {
  /** Dollars, e.g. 12.50 — not cents. Individual adapters convert as their processor requires. */
  amount: number;
  idempotencyKey: string;
  /** Freeform, adapter-specific extras (e.g. a reader/device id for a terminal-based adapter). */
  metadata?: Record<string, unknown>;
  /**
   * When true, the adapter should attempt to save the card for a possible
   * later charge (e.g. a tip added after the tab closes) — requires the
   * guest's consent, captured before this call. Adapters that don't
   * support saving a card should simply ignore this rather than fail the
   * whole pre-authorization over it.
   */
  saveCardForLaterUse?: boolean;
}

export interface SavedChargeRequest {
  providerCustomerId: string;
  savedPaymentMethodId: string;
  /** Dollars, e.g. 1.50 — not cents. */
  amount: number;
  idempotencyKey: string;
}

export interface CaptureRequest {
  /** The processor's own reference for the pre-authorized charge (PaymentResult.providerTransactionId from preAuthorize). */
  providerTransactionId: string;
  /** Omit to capture the full pre-authorized amount. */
  amountToCapture?: number;
  idempotencyKey: string;
}

export interface RefundRequest {
  providerTransactionId: string;
  /** Omit for a full refund. */
  amount?: number;
  reason?: string;
  idempotencyKey: string;
}

export interface TipRequest {
  providerTransactionId: string;
  tipAmount: number;
  idempotencyKey: string;
}

export interface PaymentResult {
  success: boolean;
  /** The processor's own reference for this charge — required when success is true. */
  providerTransactionId?: string;
  /** Last 4 digits of the card, when the processor returns it. Never a full PAN. */
  cardLastFour?: string;
  declineReason?: string;
  /** The processor's raw response, stored verbatim in PaymentTransaction.gatewayResponseRaw for audit purposes. */
  raw?: unknown;
  /** Set together, only when AuthRequest.saveCardForLaterUse was requested AND the provider actually returned a reusable card/customer reference. */
  providerCustomerId?: string;
  savedPaymentMethodId?: string;
}

export interface TerminalStatus {
  online: boolean;
  detail?: string;
}

export class PaymentAdapterError extends Error {
  constructor(message: string, public cause?: unknown) {
    super(message);
    this.name = "PaymentAdapterError";
  }
}
