// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { guestApi } from "../lib/guestApi";

/**
 * Only reached when a guest's payment method genuinely required a
 * redirect away from the app (e.g. a 3D Secure challenge) — the common
 * case, a plain card, resolves entirely in-page via
 * GuestCheckoutModal/StripeCheckoutStep's `redirect: "if_required"` and
 * never lands here. tabId/transactionId come from the return_url query
 * this app itself set (not Stripe's own `payment_intent` param), so
 * finalize can be called the same way as the in-page path.
 */
export default function GuestCheckoutCompletePage() {
  const { qrToken } = useParams<{ qrToken: string }>();
  const [searchParams] = useSearchParams();
  const tabId = searchParams.get("tabId");
  const transactionId = searchParams.get("transactionId");

  const [status, setStatus] = useState<"checking" | "success" | "processing" | "error">("checking");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function poll(attempt: number) {
      if (!tabId || !transactionId) {
        setStatus("error");
        setError("Missing checkout details.");
        return;
      }
      try {
        const result = await guestApi.finalizeCheckout(tabId, transactionId);
        if (cancelled) return;
        if (result.stillProcessing) {
          if (attempt < 3) {
            setTimeout(() => poll(attempt + 1), 1500);
          } else {
            setStatus("processing");
          }
          return;
        }
        setStatus("success");
      } catch (err) {
        if (cancelled) return;
        setStatus("error");
        setError(err instanceof Error ? err.message : "Checkout failed.");
      }
    }

    poll(0);
    return () => {
      cancelled = true;
    };
  }, [tabId, transactionId]);

  return (
    <div className="flex h-screen flex-col items-center justify-center gap-4 bg-[var(--pos-bg)] p-6 text-center text-[var(--pos-text)]">
      {status === "checking" && <p className="text-[var(--pos-text-muted)]">Confirming your payment...</p>}
      {status === "success" && (
        <>
          <p className="text-lg font-bold text-[var(--pos-success)]">You're all set!</p>
          <p className="text-sm text-[var(--pos-text-muted)]">Thanks for stopping by — your tab is closed.</p>
        </>
      )}
      {status === "processing" && (
        <p className="text-[var(--pos-text-muted)]">Your payment is still processing — check back in a moment.</p>
      )}
      {status === "error" && (
        <>
          <p className="text-[var(--pos-danger)]">{error ?? "Something went wrong."}</p>
          {qrToken && (
            <Link to={`/table/${qrToken}`} className="text-sm text-[var(--pos-text-muted)] underline">
              Back to your table
            </Link>
          )}
        </>
      )}
    </div>
  );
}
