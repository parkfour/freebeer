// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { splitAmountIntoShares } from "../lib/billing";
import type { Tab } from "../types";

interface SplitCheckoutStepperProps {
  tab: Tab;
  shareCount: number;
  /** subtotal+tax+deposit, tip excluded — same precedent as the old bulk split. */
  chargeableTotal: number;
  onSettled: (tab: Tab) => void;
  onDone: () => void;
}

/**
 * Per-share, mixed-tender split checkout: staff picks a share count
 * (ActiveBillSidebar's split-bill buttons), then this walks through each
 * share in turn, letting staff independently charge it to card or take a
 * cash tender before moving to the next. Own local state, deliberately
 * NOT folded into ActiveBillSidebar's tenderType/amountTendered pair —
 * those stay reserved for the whole-tab charge flow, so a leftover
 * per-share cash amount can never bleed into a later whole-tab charge.
 *
 * One Idempotency-Key (a fresh UUID, generated once on mount) is reused
 * across every share of this split — see api.ts's doc comment on
 * splitCheckoutCardShare/CashShare for why. A declined card share or an
 * insufficient cash tender never advances shareIndex; retrying the same
 * share bumps retryAttempt so the resulting server-side idempotency key
 * is genuinely fresh (a decline is a terminal, permanently-cached outcome
 * under its own key — see paymentTransactionService.ts's
 * isSplitFullySettled doc comment). There is deliberately no
 * resume-a-partial-split feature: Cancel just stops here, same posture as
 * the old bulk split's own partial-decline case (the tab stays OPEN with
 * whatever's already captured).
 */
export function SplitCheckoutStepper({ tab, shareCount, chargeableTotal, onSettled, onDone }: SplitCheckoutStepperProps) {
  const [splitIdempotencyKey] = useState(() => crypto.randomUUID());
  const [shareIndex, setShareIndex] = useState(0);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [tender, setTender] = useState<"CARD" | "CASH">("CARD");
  const [amountTendered, setAmountTendered] = useState("");
  const [settling, setSettling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shareAmounts = useMemo(() => splitAmountIntoShares(chargeableTotal, shareCount), [chargeableTotal, shareCount]);
  const shareAmount = shareAmounts[shareIndex];

  const tenderedNumber = Number(amountTendered);
  const changeDue = Number.isFinite(tenderedNumber) ? Math.round((tenderedNumber - shareAmount) * 100) / 100 : null;

  function advanceOrFinish(updatedTab: Tab) {
    onSettled(updatedTab);
    if (shareIndex + 1 < shareCount) {
      setShareIndex((i) => i + 1);
      setRetryAttempt(0);
      setTender("CARD");
      setAmountTendered("");
      setError(null);
    } else {
      onDone();
    }
  }

  async function handleChargeCard() {
    setError(null);
    setSettling(true);
    try {
      const { tab: updatedTab, transaction } = await api.splitCheckoutCardShare(
        tab.id,
        chargeableTotal,
        shareCount,
        shareIndex,
        retryAttempt,
        splitIdempotencyKey
      );
      if (transaction.state !== "CAPTURED") {
        setError(transaction.declineReason ?? "Card declined.");
        setRetryAttempt((n) => n + 1);
        return;
      }
      advanceOrFinish(updatedTab);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Charge failed.");
      setRetryAttempt((n) => n + 1);
    } finally {
      setSettling(false);
    }
  }

  async function handleTakeCash() {
    if (!Number.isFinite(tenderedNumber) || tenderedNumber < shareAmount) {
      setError("Amount tendered must cover this share.");
      return;
    }
    setError(null);
    setSettling(true);
    try {
      const { tab: updatedTab } = await api.splitCheckoutCashShare(
        tab.id,
        chargeableTotal,
        shareCount,
        shareIndex,
        retryAttempt,
        tenderedNumber,
        splitIdempotencyKey
      );
      advanceOrFinish(updatedTab);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cash checkout failed.");
      setRetryAttempt((n) => n + 1);
    } finally {
      setSettling(false);
    }
  }

  return (
    <div className="mb-3 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3" data-testid="split-checkout-stepper">
      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]" data-testid="split-share-heading">
        Share {shareIndex + 1} of {shareCount} — ${shareAmount.toFixed(2)}
      </p>

      {error && (
        <p role="alert" className="mb-2 text-sm text-[var(--pos-danger)]">
          {error}
        </p>
      )}

      <div className="mb-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="split-tender-card"
          aria-pressed={tender === "CARD"}
          onClick={() => setTender("CARD")}
          className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
            tender === "CARD"
              ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]"
              : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
          }`}
        >
          Card
        </button>
        <button
          type="button"
          data-testid="split-tender-cash"
          aria-pressed={tender === "CASH"}
          onClick={() => setTender("CASH")}
          className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
            tender === "CASH"
              ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]"
              : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
          }`}
        >
          Cash
        </button>
      </div>

      {tender === "CASH" && (
        <>
          <input
            type="number"
            min={0}
            step={0.01}
            placeholder="Amount tendered"
            data-testid="split-amount-tendered-input"
            value={amountTendered}
            onChange={(e) => setAmountTendered(e.target.value)}
            className="mb-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-transparent
              px-3 py-2 text-sm text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)]"
          />
          {changeDue !== null && (
            <p className="mb-2 text-sm text-[var(--pos-text-muted)]" data-testid="split-change-due">
              Change due: ${Math.max(changeDue, 0).toFixed(2)}
            </p>
          )}
        </>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="split-cancel-button"
          disabled={settling}
          onClick={onDone}
          className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm font-semibold
            text-[var(--pos-text)] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="split-settle-share-button"
          disabled={settling}
          onClick={tender === "CASH" ? handleTakeCash : handleChargeCard}
          className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2 text-sm font-bold text-[var(--pos-accent-contrast)]
            disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {settling ? "..." : tender === "CASH" ? "Take Cash" : "Charge Share"}
        </button>
      </div>
    </div>
  );
}
