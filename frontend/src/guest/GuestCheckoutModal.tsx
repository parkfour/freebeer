// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { useParams } from "react-router-dom";
import { X } from "lucide-react";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { useGuestStore } from "../store/useGuestStore";
import { guestApi, type TipSelection } from "../lib/guestApi";
import { computeGuestTotal } from "../lib/guestBilling";
import type { Tab } from "../types";

const TIP_PERCENTS: (18 | 20 | 25)[] = [18, 20, 25];

interface StripeSession {
  stripePromise: Promise<Stripe | null>;
  clientSecret: string;
  transactionId: string;
}

interface StripeCheckoutStepProps {
  tabId: string;
  qrToken: string;
  transactionId: string;
  total: number;
  onSuccess: (tab: Tab) => void;
}

/**
 * Renders once /checkout/start has already created a real PaymentIntent
 * (see GuestCheckoutModal.handleStartCheckout). confirmPayment's
 * `redirect: "if_required"` keeps a plain card fully in-page — only a
 * payment method that genuinely needs a redirect (e.g. 3D Secure) leaves
 * this page at all, in which case GuestCheckoutCompletePage picks up the
 * same finalize call on return.
 */
function StripeCheckoutStep({ tabId, qrToken, transactionId, total, onSuccess }: StripeCheckoutStepProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function finalizeWithRetry(attempts = 3): Promise<void> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const result = await guestApi.finalizeCheckout(tabId, transactionId);
      if (!result.stillProcessing) {
        onSuccess(result.tab);
        return;
      }
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    setError("Your payment is still processing — check back in a moment.");
  }

  async function handleConfirm() {
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);
    try {
      const { error: confirmError } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: `${window.location.origin}/table/${qrToken}/checkout-complete?tabId=${tabId}&transactionId=${transactionId}`,
        },
        redirect: "if_required",
      });
      if (confirmError) {
        setError(confirmError.message ?? "Payment failed.");
        return;
      }
      await finalizeWithRetry();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div data-testid="stripe-checkout-step">
      <div data-testid="stripe-payment-element" className="mb-4">
        <PaymentElement />
      </div>
      {error && <p className="mb-3 text-sm text-[var(--pos-danger)]">{error}</p>}
      <button
        type="button"
        data-testid="stripe-confirm-button"
        disabled={submitting || !stripe || !elements}
        onClick={handleConfirm}
        className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-3 font-bold
          text-[var(--pos-accent-contrast)] disabled:opacity-40"
      >
        {submitting ? "Charging..." : `Pay $${total.toFixed(2)}`}
      </button>
    </div>
  );
}

export function GuestCheckoutModal() {
  const params = useParams<{ qrToken: string }>();
  const qrToken = params.qrToken ?? "";

  const checkoutOpen = useGuestStore((s) => s.checkoutOpen);
  const closeCheckout = useGuestStore((s) => s.closeCheckout);
  const tab = useGuestStore((s) => s.tab);
  const featureFlags = useGuestStore((s) => s.featureFlags);
  const tipSelection = useGuestStore((s) => s.tipSelection);
  const setTipSelection = useGuestStore((s) => s.setTipSelection);
  const setTab = useGuestStore((s) => s.setTab);

  const [customAmount, setCustomAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [stripeSession, setStripeSession] = useState<StripeSession | null>(null);

  if (!checkoutOpen || !tab) return null;

  const effectiveTip: TipSelection = tipSelection ?? { type: "percent", percent: 18 };
  const bottleDepositAmount = featureFlags?.bottleDepositEnabled ? Number(featureFlags.bottleDepositAmount) : 0;
  const { subtotal, tax, taxLines, deposit, tip, total } = computeGuestTotal(tab.orderItems, effectiveTip, bottleDepositAmount);

  function selectPercent(percent: 18 | 20 | 25) {
    setTipSelection({ type: "percent", percent });
  }

  function selectCustom(value: string) {
    setCustomAmount(value);
    const amount = Number(value);
    setTipSelection({ type: "custom", amount: Number.isFinite(amount) ? amount : 0 });
  }

  async function handleStartCheckout() {
    if (!tab) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await guestApi.startCheckout(tab.id, effectiveTip);
      if (result.mock) {
        setTab(result.tab);
        setSuccess(true);
      } else {
        setStripeSession({
          stripePromise: loadStripe(result.publishableKey),
          clientSecret: result.clientSecret,
          transactionId: result.transactionId,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleStripeSuccess(paidTab: Tab) {
    setTab(paidTab);
    setSuccess(true);
  }

  function handleClose() {
    setSuccess(false);
    setError(null);
    setCustomAmount("");
    setStripeSession(null);
    closeCheckout();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Checkout"
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/70 sm:items-center"
      onClick={handleClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--pos-surface-border)]
          bg-[var(--pos-surface)] p-5 sm:rounded-[var(--pos-radius)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">Checkout</h2>
          <button type="button" onClick={handleClose} aria-label="Close">
            <X size={22} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>

        {success ? (
          <div className="py-6 text-center">
            <p className="mb-2 text-lg font-bold text-[var(--pos-success)]">You're all set!</p>
            <p className="text-sm text-[var(--pos-text-muted)]">Thanks for stopping by — your tab is closed.</p>
          </div>
        ) : (
          <>
            <div className="mb-4 space-y-1 text-sm">
              <div className="flex justify-between text-[var(--pos-text-muted)]">
                <span>Subtotal</span>
                <span data-testid="guest-checkout-subtotal">${subtotal.toFixed(2)}</span>
              </div>
              {taxLines.length > 0 ? (
                    taxLines.map((line) => (
                      <div key={line.taxId} className="flex justify-between text-[var(--pos-text-muted)]" data-testid="guest-checkout-tax-line">
                        <span>{line.name}</span>
                        <span>${line.amount.toFixed(2)}</span>
                      </div>
                    ))
              ) : (
                    <div className="flex justify-between text-[var(--pos-text-muted)]">
                      <span>Tax</span>
                      <span data-testid="guest-checkout-tax">${tax.toFixed(2)}</span>
                    </div>
              )}
              {deposit > 0 && (
                <div className="flex justify-between text-[var(--pos-text-muted)]">
                  <span>Bottle/Can Deposit</span>
                  <span data-testid="guest-checkout-deposit">${deposit.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between text-[var(--pos-text-muted)]">
                <span>Tip</span>
                <span data-testid="guest-checkout-tip">${tip.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-[var(--pos-text)]">
                <span>Total</span>
                <span data-testid="guest-checkout-total">${total.toFixed(2)}</span>
              </div>
            </div>

            {stripeSession ? (
              <Elements stripe={stripeSession.stripePromise} options={{ clientSecret: stripeSession.clientSecret }}>
                <StripeCheckoutStep
                  tabId={tab.id}
                  qrToken={qrToken}
                  transactionId={stripeSession.transactionId}
                  total={total}
                  onSuccess={handleStripeSuccess}
                />
              </Elements>
            ) : (
              <>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">Add a tip</p>
                <div className="mb-3 grid grid-cols-4 gap-2">
                  {TIP_PERCENTS.map((percent) => {
                    const selected = effectiveTip.type === "percent" && effectiveTip.percent === percent;
                    return (
                      <button
                        key={percent}
                        type="button"
                        data-testid={`tip-${percent}`}
                        aria-pressed={selected}
                        onClick={() => selectPercent(percent)}
                        className={`rounded-[var(--pos-radius-control)] border py-3 text-sm font-semibold ${
                          selected
                            ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]"
                            : "border-[var(--pos-surface-border)] text-[var(--pos-text)]"
                        }`}
                      >
                        {percent}%
                      </button>
                    );
                  })}
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    placeholder="Custom"
                    data-testid="tip-custom-input"
                    value={customAmount}
                    onChange={(e) => selectCustom(e.target.value)}
                    className={`w-full rounded-[var(--pos-radius-control)] border bg-[var(--pos-bg)] px-2 py-3 text-center text-sm
                      text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)] ${
                        effectiveTip.type === "custom" ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"
                      }`}
                  />
                </div>

                {error && <p className="mb-3 text-sm text-[var(--pos-danger)]">{error}</p>}

                <button
                  type="button"
                  disabled={submitting || tab.orderItems.length === 0}
                  onClick={handleStartCheckout}
                  className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-3 font-bold
                    text-[var(--pos-accent-contrast)] disabled:opacity-40"
                >
                  {submitting ? "Charging..." : `Pay $${total.toFixed(2)}`}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
