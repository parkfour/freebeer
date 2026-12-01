// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { useStore } from "../store/useStore";
import { computeTotal, splitAmountIntoShares } from "../lib/billing";
import { computeGuestTipAmount } from "../lib/guestBilling";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import { getTerminalSettings } from "../lib/terminalSettings";
import { SplitCheckoutStepper } from "./SplitCheckoutStepper";
import type { TipSelection } from "../lib/guestApi";

const SPLIT_OPTIONS = [1, 2, 3, 4];
const TIP_PERCENTS: (18 | 20 | 25)[] = [18, 20, 25];

export function ActiveBillSidebar() {
  const selectedTabId = useStore((s) => s.selectedTabId);
  const tabs = useStore((s) => s.tabs);
  const updateTab = useStore((s) => s.updateTab);
  const featureFlags = useStore((s) => s.featureFlags);
  const openKioskCheckout = useStore((s) => s.openKioskCheckout);
  const tab = tabs.find((t) => t.id === selectedTabId);

  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();
  const [restoreVolume, setRestoreVolume] = useState(false);
  const [saveCardForLaterUse, setSaveCardForLaterUse] = useState(false);
  const [charging, setCharging] = useState(false);
  const [tenderType, setTenderType] = useState<"CARD" | "CASH">("CARD");
  const [amountTendered, setAmountTendered] = useState("");
  const [splitShareCount, setSplitShareCount] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lateTipAmounts, setLateTipAmounts] = useState<Record<string, string>>({});
  // No tip pre-selected — unlike the guest self-checkout flow, a staff-
  // mediated charge shouldn't silently default to adding one.
  const [tipSelection, setTipSelection] = useState<TipSelection | null>(null);
  const [customTipAmount, setCustomTipAmount] = useState("");

  if (!tab) {
    return (
      <aside className="flex w-80 flex-col border-l border-[var(--pos-surface-border)] bg-[var(--pos-bg)] p-4">
        <p className="text-sm text-[var(--pos-text-muted)]">Select a tab to view its bill.</p>
      </aside>
    );
  }

  const bottleDepositAmount = featureFlags?.bottleDepositEnabled ? Number(featureFlags.bottleDepositAmount) : 0;
  const { subtotal, tax, taxLines, deposit, total } = computeTotal(tab.orderItems, bottleDepositAmount);
  const tipAmount = tipSelection ? computeGuestTipAmount(subtotal, tipSelection) : 0;
  // Rounded to the cent for amounts actually sent to the payment API —
  // floating-point subtotal + tax (e.g. 7 + 0.56) can land a fraction of a
  // cent off zero, which .toFixed(2) hides on screen but a real charge
  // amount shouldn't carry. The tip is charged separately at checkout (see
  // handleCharge) — it's not part of what's pre-authorized here.
  const chargeableTotal = Math.round(total * 100) / 100;
  const grandTotal = Math.round((total + tipAmount) * 100) / 100;
  const capturedTransactions = (tab.paymentTransactions ?? []).filter((t) => t.state === "CAPTURED");

  // Card-only, and only once this terminal has actually been set up as
  // touch-capable with a PIN (TerminalSetupModal.tsx) — a venue can turn
  // the kiosk flow on venue-wide and it still won't fire on a terminal
  // nobody's confirmed as touch/PIN-ready.
  const terminalSettings = getTerminalSettings();
  const kioskEligible =
    tenderType === "CARD" &&
    featureFlags?.kioskCheckoutEnabled === true &&
    terminalSettings?.touchCapable === true &&
    !!terminalSettings.pin;

  async function handleVoid() {
    if (!tab) return;
    setActionError(null);
    try {
      await requestAction("Void tab", async (creds) => {
        const voided = await api.voidTab(tab.id, creds, restoreVolume);
        updateTab(voided);
      });
    } catch {
      // cancelled — nothing to do; a real failure is shown inline in the step-up modal itself
    }
  }

  async function handleCharge() {
    if (!tab) return;
    setActionError(null);
    setCharging(true);
    try {
      // A CARD_PREAUTH tab already carries a real hold placed at open
      // time (see OpenTabPrompt.tsx / VenueFeatureFlags.tabOpenPolicy) —
      // skip preauth-ing a second time and capture straight against it.
      // Keyed off the venue's current policy, not the hold's dollar
      // amount: CARD_FOR_ID's identity-verification preauth is a small
      // nonzero amount too (verified live against Square Terminal's
      // sandbox — it rejects a literal $0 auth), so amount alone can't
      // tell the two apart.
      const hasRealHold =
        featureFlags?.tabOpenPolicy === "CARD_PREAUTH" && (tab.paymentTransactions ?? []).some((t) => t.state === "AUTHORIZED");
      if (!hasRealHold) {
        await api.preauthTab(tab.id, chargeableTotal, saveCardForLaterUse);
      }
      if (kioskEligible) {
        // Handoff to the customer — CheckoutKiosk.tsx takes it from here
        // (tip select -> signature -> checkoutTab itself), including
        // updating this tab in the store once it resolves.
        openKioskCheckout(tab.id, chargeableTotal, subtotal);
        return;
      }
      if (tenderType === "CARD") {
        // Non-kiosk Card always goes through the dual-receipt flow now —
        // no staff-picked tip for Card outside the kiosk (see the hidden
        // tip-tier block below). Prints blank-tip merchant + customer
        // copies and parks the tab AWAITING_TIP; the written-in tip gets
        // settled later, in one batch, at cash-drawer session close (see
        // CashDrawerPanel.tsx).
        const { tab: parkedTab } = await api.startDualReceiptCheckout(tab.id);
        updateTab(parkedTab);
        return;
      }
      const { tab: paidTab } = await api.checkoutTab(tab.id, tipAmount);
      updateTab(paidTab);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Charge failed.");
    } finally {
      setCharging(false);
    }
  }

  const tenderedNumber = Number(amountTendered);
  const changeDue =
    tenderType === "CASH" && Number.isFinite(tenderedNumber) ? Math.round((tenderedNumber - grandTotal) * 100) / 100 : null;

  async function handleCashCheckout() {
    if (!tab) return;
    if (!Number.isFinite(tenderedNumber) || tenderedNumber < grandTotal) {
      setActionError("Amount tendered must cover the total.");
      return;
    }
    setActionError(null);
    setCharging(true);
    try {
      const { tab: paidTab } = await api.cashCheckoutTab(tab.id, tenderedNumber, tipAmount);
      updateTab(paidTab);
      setAmountTendered("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Cash checkout failed.");
    } finally {
      setCharging(false);
    }
  }

  async function handleRefund(transactionId: string) {
    if (!tab) return;
    setActionError(null);
    try {
      await requestAction("Refund transaction", async (creds) => {
        const refunded = await api.refundTransaction(tab.id, transactionId, creds);
        updateTab({
          ...tab,
          paymentTransactions: (tab.paymentTransactions ?? []).map((t) => (t.id === refunded.id ? refunded : t)),
        });
      });
    } catch {
      // cancelled
    }
  }

  async function handleAddLateTip(transactionId: string) {
    if (!tab) return;
    const amount = Number(lateTipAmounts[transactionId]);
    if (!Number.isFinite(amount) || amount <= 0) {
      setActionError("Enter a tip amount greater than $0.");
      return;
    }
    setActionError(null);
    try {
      await requestAction("Add tip", async (creds) => {
        const lateTip = await api.chargeLateTip(tab.id, transactionId, amount, creds);
        updateTab({ ...tab, paymentTransactions: [...(tab.paymentTransactions ?? []), lateTip] });
        setLateTipAmounts((prev) => ({ ...prev, [transactionId]: "" }));
      });
    } catch {
      // cancelled
    }
  }

  return (
    <aside
      className="flex w-80 flex-col border-l border-[var(--pos-surface-border)] bg-[var(--pos-bg)] p-4"
      data-testid="active-bill-sidebar"
    >
      {privilegedActionModal}
      <h2 className="mb-1 text-lg font-bold text-[var(--pos-text)]">{tab.tabName}</h2>
      <p className="mb-4 text-xs uppercase tracking-wide text-[var(--pos-text-muted)]">{tab.status}</p>

      <ul className="mb-4 flex-1 space-y-2 overflow-y-auto" data-testid="bill-line-items">
        {tab.orderItems.map((oi) => (
          <li key={oi.id} className="flex items-center justify-between text-sm">
            <span className="text-[var(--pos-text)]">
              {oi.variant?.item?.name ? `${oi.variant.item.name} — ${oi.variant.name}` : oi.variant?.name ?? "Item"}
            </span>
            <span className="text-[var(--pos-text-muted)]">${Number(oi.price).toFixed(2)}</span>
          </li>
        ))}
        {tab.orderItems.length === 0 && (
          <li className="text-sm text-[var(--pos-text-muted)]">No items yet.</li>
        )}
      </ul>

      <div className="mb-3 space-y-1 border-t border-[var(--pos-surface-border)] pt-3 text-sm">
        <div className="flex justify-between text-[var(--pos-text-muted)]">
          <span>Subtotal</span>
          <span data-testid="bill-subtotal">${subtotal.toFixed(2)}</span>
        </div>
        {taxLines.length > 0 ? (
          taxLines.map((line) => (
            <div key={line.taxId} className="flex justify-between text-[var(--pos-text-muted)]" data-testid="bill-tax-line">
              <span>{line.name}</span>
              <span>${line.amount.toFixed(2)}</span>
            </div>
          ))
        ) : (
          <div className="flex justify-between text-[var(--pos-text-muted)]">
            <span>Tax</span>
            <span data-testid="bill-tax">${tax.toFixed(2)}</span>
          </div>
        )}
        {deposit > 0 && (
          <div className="flex justify-between text-[var(--pos-text-muted)]">
            <span>Bottle/Can Deposit</span>
            <span data-testid="bill-deposit">${deposit.toFixed(2)}</span>
          </div>
        )}
        <div className="flex justify-between text-[var(--pos-text-muted)]">
          <span>Tip</span>
          <span data-testid="bill-tip">${tipAmount.toFixed(2)}</span>
        </div>
        <div className="flex justify-between text-base font-bold text-[var(--pos-text)]">
          <span>Total</span>
          <span data-testid="bill-total">${grandTotal.toFixed(2)}</span>
        </div>
      </div>

      {actionError && (
        <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
          {actionError}
        </p>
      )}

      {tab.status === "OPEN" && tenderType === "CASH" && (
        <div className="mb-3">
          <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Tip</p>
          <div className="grid grid-cols-4 gap-2">
            {TIP_PERCENTS.map((percent) => {
              const selected = tipSelection?.type === "percent" && tipSelection.percent === percent;
              return (
                <button
                  key={percent}
                  type="button"
                  data-testid={`tip-${percent}`}
                  aria-pressed={selected}
                  onClick={() => {
                    setCustomTipAmount("");
                    setTipSelection({ type: "percent", percent });
                  }}
                  className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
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
              value={customTipAmount}
              onChange={(e) => {
                const value = e.target.value;
                setCustomTipAmount(value);
                const amount = Number(value);
                setTipSelection(value ? { type: "custom", amount: Number.isFinite(amount) ? amount : 0 } : null);
              }}
              className={`w-full rounded-[var(--pos-radius-control)] border bg-transparent px-2 py-2 text-center text-sm
                text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)] ${
                  tipSelection?.type === "custom" ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"
                }`}
            />
          </div>
        </div>
      )}

      {tab.status === "OPEN" && splitShareCount === null && total > 0 && (
        <div className="mb-3">
          <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Split bill</p>
          <div className="flex gap-2">
            {SPLIT_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                data-testid={`split-bill-${n}`}
                disabled={charging}
                onClick={() => setSplitShareCount(n)}
                className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm
                  text-[var(--pos-text)] hover:border-[var(--pos-accent)] disabled:opacity-40 disabled:cursor-not-allowed"
              >
                ${splitAmountIntoShares(total, n)[0].toFixed(2)}
              </button>
            ))}
          </div>
        </div>
      )}

      {tab.status === "OPEN" && splitShareCount !== null && (
        <SplitCheckoutStepper
          tab={tab}
          shareCount={splitShareCount}
          chargeableTotal={chargeableTotal}
          onSettled={updateTab}
          onDone={() => setSplitShareCount(null)}
        />
      )}

      {tab.status === "OPEN" && splitShareCount === null && kioskEligible && (
        <p className="mb-3 text-xs text-[var(--pos-text-muted)]" data-testid="kiosk-eligible-note">
          Customer will pick a tip and sign on screen.
        </p>
      )}

      {tab.status === "OPEN" && splitShareCount === null && !kioskEligible && tenderType === "CARD" && (
        <p className="mb-3 text-xs text-[var(--pos-text-muted)]" data-testid="dual-receipt-note">
          A receipt will print for the customer to sign — the tip is entered at till close.
        </p>
      )}

      {tab.status === "AWAITING_TIP" && (
        <p className="mb-3 text-xs text-[var(--pos-text-muted)]" data-testid="awaiting-tip-note">
          Waiting on a written-in tip — settle it from Settle Card Tips, or void this tab if it shouldn't be charged.
        </p>
      )}

      {(tab.status === "OPEN" || tab.status === "AWAITING_TIP") && (
        <label className="mb-2 flex items-center gap-2 text-xs text-[var(--pos-text-muted)]">
          <input
            type="checkbox"
            data-testid="restore-volume-checkbox"
            checked={restoreVolume}
            onChange={(e) => setRestoreVolume(e.target.checked)}
          />
          Restore tap volume on void (items were never poured)
        </label>
      )}

      {tab.status === "OPEN" && (
        <label className="mb-2 flex items-center gap-2 text-xs text-[var(--pos-text-muted)]">
          <input
            type="checkbox"
            data-testid="save-card-checkbox"
            checked={saveCardForLaterUse}
            onChange={(e) => setSaveCardForLaterUse(e.target.checked)}
          />
          Guest agrees to save card for adding a tip after close-out
        </label>
      )}

      {tab.status === "OPEN" && splitShareCount === null && (
        <div className="mb-3">
          <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Tender</p>
          <div className="mb-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="tender-card"
              aria-pressed={tenderType === "CARD"}
              onClick={() => setTenderType("CARD")}
              className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                tenderType === "CARD"
                  ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]"
                  : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              Card
            </button>
            <button
              type="button"
              data-testid="tender-cash"
              aria-pressed={tenderType === "CASH"}
              onClick={() => setTenderType("CASH")}
              className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                tenderType === "CASH"
                  ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]"
                  : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              Cash
            </button>
          </div>
          {tenderType === "CASH" && (
            <>
              <input
                type="number"
                min={0}
                step={0.01}
                placeholder="Amount tendered"
                data-testid="amount-tendered-input"
                value={amountTendered}
                onChange={(e) => setAmountTendered(e.target.value)}
                className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-transparent
                  px-3 py-2 text-sm text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)]"
              />
              {changeDue !== null && (
                <p className="mt-1 text-sm text-[var(--pos-text-muted)]" data-testid="change-due">
                  Change due: ${Math.max(changeDue, 0).toFixed(2)}
                </p>
              )}
            </>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          data-testid="void-tab-button"
          disabled={tab.status !== "OPEN" && tab.status !== "AWAITING_TIP"}
          onClick={handleVoid}
          className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-3 font-semibold
            text-[var(--pos-text)] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Void Tab
        </button>
        {splitShareCount === null && (
          <button
            type="button"
            data-testid="charge-button"
            disabled={tab.status !== "OPEN" || charging}
            onClick={tenderType === "CASH" ? handleCashCheckout : handleCharge}
            className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-3 font-bold text-[var(--pos-accent-contrast)]
              disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {charging ? "Charging..." : `${tenderType === "CASH" ? "Cash" : "Charge"} $${grandTotal.toFixed(2)}`}
          </button>
        )}
      </div>

      {tab.status === "PAID" && capturedTransactions.length > 0 && (
        <div className="mt-3 border-t border-[var(--pos-surface-border)] pt-3">
          <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Refund</p>
          <div className="space-y-2">
            {capturedTransactions.map((txn) => (
              <button
                key={txn.id}
                type="button"
                data-testid={`refund-button-${txn.id}`}
                onClick={() => handleRefund(txn.id)}
                className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm
                  font-semibold text-[var(--pos-text)] hover:border-[var(--pos-accent)]"
              >
                Refund ${Number(txn.amount).toFixed(2)}
              </button>
            ))}
          </div>
        </div>
      )}

      {tab.status === "PAID" &&
        capturedTransactions.some((txn) => txn.providerCustomerId && txn.savedPaymentMethodId) && (
          <div className="mt-3 border-t border-[var(--pos-surface-border)] pt-3">
            <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Add tip</p>
            <div className="space-y-2">
              {capturedTransactions
                .filter((txn) => txn.providerCustomerId && txn.savedPaymentMethodId)
                .map((txn) => (
                  <div key={txn.id} className="flex gap-2">
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="$0.00"
                      data-testid={`late-tip-amount-${txn.id}`}
                      value={lateTipAmounts[txn.id] ?? ""}
                      onChange={(e) => setLateTipAmounts((prev) => ({ ...prev, [txn.id]: e.target.value }))}
                      className="w-20 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-transparent
                        px-2 py-2 text-sm text-[var(--pos-text)]"
                    />
                    <button
                      type="button"
                      data-testid={`add-tip-button-${txn.id}`}
                      onClick={() => handleAddLateTip(txn.id)}
                      className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm
                        font-semibold text-[var(--pos-text)] hover:border-[var(--pos-accent)]"
                    >
                      Add Tip
                    </button>
                  </div>
                ))}
            </div>
          </div>
        )}
    </aside>
  );
}
