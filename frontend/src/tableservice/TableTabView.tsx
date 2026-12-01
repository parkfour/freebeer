// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { LeftNav } from "../components/LeftNav";
import { ActionGrid } from "../components/ActionGrid";
import { TableItemList } from "./TableItemList";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { computeTotal } from "../lib/billing";
import { computeGuestTipAmount } from "../lib/guestBilling";
import { getTerminalSettings } from "../lib/terminalSettings";
import type { TipSelection } from "../lib/guestApi";
import type { Tab } from "../types";

const TIP_PERCENTS: (18 | 20 | 25)[] = [18, 20, 25];

/**
 * Order + bill for one table's tab — the mobile-shaped counterpart to
 * ActiveBillSidebar (same underlying api calls/billing math, all-new
 * full-width markup; ActiveBillSidebar's own markup is a fixed-width
 * desktop sidebar that doesn't fit a phone). Item entry itself is NOT
 * reimplemented here: LeftNav/ActionGrid are reused exactly as the
 * bartender rail uses them, reading/writing the same shared useStore —
 * selecting this tab (below) is what makes ActionGrid's variant taps
 * add to the right tab.
 */
export function TableTabView({ tab, tableNumber, onBack }: { tab: Tab; tableNumber: number; onBack: () => void }) {
  const selectTab = useStore((s) => s.selectTab);
  const updateTab = useStore((s) => s.updateTab);
  const activeCategory = useStore((s) => s.activeCategory);
  const featureFlags = useStore((s) => s.featureFlags);
  const openKioskCheckout = useStore((s) => s.openKioskCheckout);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [tenderType, setTenderType] = useState<"CARD" | "CASH">("CARD");
  const [amountTendered, setAmountTendered] = useState("");
  const [tipSelection, setTipSelection] = useState<TipSelection | null>(null);
  const [customTipAmount, setCustomTipAmount] = useState("");
  const [charging, setCharging] = useState(false);
  const [restoreVolume, setRestoreVolume] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ActionGrid's "add to tab" calls target useStore's selectedTabId, the
  // same global selection the desktop bartender rail uses — this view IS
  // this table's tab for as long as it's on screen.
  useEffect(() => {
    selectTab(tab.id);
  }, [tab.id, selectTab]);

  const bottleDepositAmount = featureFlags?.bottleDepositEnabled ? Number(featureFlags.bottleDepositAmount) : 0;
  const { subtotal, tax, deposit, total } = computeTotal(tab.orderItems, bottleDepositAmount);
  const tipAmount = tipSelection ? computeGuestTipAmount(subtotal, tipSelection) : 0;
  const chargeableTotal = Math.round(total * 100) / 100;
  const grandTotal = Math.round((total + tipAmount) * 100) / 100;
  const tenderedNumber = Number(amountTendered);
  const changeDue =
    tenderType === "CASH" && Number.isFinite(tenderedNumber) ? Math.round((tenderedNumber - grandTotal) * 100) / 100 : null;
  const capturedTransactions = (tab.paymentTransactions ?? []).filter((t) => t.state === "CAPTURED");

  // Same eligibility/reasoning as ActiveBillSidebar.tsx's handleCharge —
  // card-only, and only once this terminal is confirmed touch+PIN-ready.
  const terminalSettings = getTerminalSettings();
  const kioskEligible =
    tenderType === "CARD" &&
    featureFlags?.kioskCheckoutEnabled === true &&
    terminalSettings?.touchCapable === true &&
    !!terminalSettings.pin;

  async function handleCharge() {
    setError(null);
    setCharging(true);
    try {
      // Same "skip a second preauth against an already-placed hold" logic
      // as ActiveBillSidebar.tsx — see its handleCharge for the reasoning
      // (policy-based, not amount-based).
      const hasRealHold =
        featureFlags?.tabOpenPolicy === "CARD_PREAUTH" && (tab.paymentTransactions ?? []).some((t) => t.state === "AUTHORIZED");
      if (!hasRealHold) {
        await api.preauthTab(tab.id, chargeableTotal, false);
      }
      if (kioskEligible) {
        openKioskCheckout(tab.id, chargeableTotal, subtotal);
        return;
      }
      if (tenderType === "CARD") {
        // Non-kiosk Card always goes through the dual-receipt flow — see
        // ActiveBillSidebar.tsx's handleCharge for the full reasoning.
        const { tab: parkedTab } = await api.startDualReceiptCheckout(tab.id);
        updateTab(parkedTab);
        return;
      }
      const { tab: paidTab } = await api.checkoutTab(tab.id, tipAmount);
      updateTab(paidTab);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Charge failed.");
    } finally {
      setCharging(false);
    }
  }

  async function handleCashCheckout() {
    if (!Number.isFinite(tenderedNumber) || tenderedNumber < grandTotal) {
      setError("Amount tendered must cover the total.");
      return;
    }
    setError(null);
    setCharging(true);
    try {
      const { tab: paidTab } = await api.cashCheckoutTab(tab.id, tenderedNumber, tipAmount);
      updateTab(paidTab);
      setAmountTendered("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cash checkout failed.");
    } finally {
      setCharging(false);
    }
  }

  async function handleVoid() {
    setError(null);
    try {
      await requestAction("Void tab", async (creds) => {
        const voided = await api.voidTab(tab.id, creds, restoreVolume);
        updateTab(voided);
      });
    } catch {
      // cancelled — nothing to do
    }
  }

  async function handleRefund(transactionId: string) {
    setError(null);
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {privilegedActionModal}
      <div className="flex items-center gap-2 border-b border-[var(--pos-surface-border)] px-3 py-2">
        <button type="button" data-testid="table-back-button" onClick={onBack} aria-label="Back to tables">
          <ArrowLeft size={20} className="text-[var(--pos-text-muted)]" />
        </button>
        <div>
          <div className="font-bold text-[var(--pos-text)]">Table {tableNumber}</div>
          <div className="text-xs text-[var(--pos-text-muted)]">{tab.status}</div>
        </div>
      </div>

      <LeftNav orientation="horizontal" />
      {activeCategory === "DRAFT" ? <ActionGrid /> : <TableItemList />}

      <div className="border-t border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-3" data-testid="table-bill-footer">
        {error && (
          <p role="alert" className="mb-2 text-sm text-[var(--pos-danger)]">
            {error}
          </p>
        )}

        <div className="mb-2 flex justify-between text-sm text-[var(--pos-text-muted)]">
          <span data-testid="table-bill-summary">
            Subtotal ${subtotal.toFixed(2)} + Tax ${tax.toFixed(2)}
            {deposit > 0 && ` + Deposit $${deposit.toFixed(2)}`}
          </span>
          <span className="text-lg font-bold text-[var(--pos-text)]">${grandTotal.toFixed(2)}</span>
        </div>

        {tab.status === "OPEN" && (
          <>
            {kioskEligible ? (
              <p className="mb-2 text-xs text-[var(--pos-text-muted)]" data-testid="kiosk-eligible-note">
                Customer will pick a tip and sign on screen.
              </p>
            ) : tenderType === "CARD" ? (
              <p className="mb-2 text-xs text-[var(--pos-text-muted)]" data-testid="dual-receipt-note">
                A receipt will print for the customer to sign — the tip is entered at till close.
              </p>
            ) : (
            <div className="mb-2 grid grid-cols-4 gap-1.5">
              {TIP_PERCENTS.map((percent) => {
                const selected = tipSelection?.type === "percent" && tipSelection.percent === percent;
                return (
                  <button
                    key={percent}
                    type="button"
                    data-testid={`table-tip-${percent}`}
                    aria-pressed={selected}
                    onClick={() => {
                      setCustomTipAmount("");
                      setTipSelection({ type: "percent", percent });
                    }}
                    className={`rounded-[var(--pos-radius-control)] border py-2 text-xs font-semibold ${
                      selected ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text)]"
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
                placeholder="Tip $"
                data-testid="table-tip-custom-input"
                value={customTipAmount}
                onChange={(e) => {
                  const value = e.target.value;
                  setCustomTipAmount(value);
                  const amount = Number(value);
                  setTipSelection(value ? { type: "custom", amount: Number.isFinite(amount) ? amount : 0 } : null);
                }}
                className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-transparent px-1 text-center text-xs text-[var(--pos-text)]"
              />
            </div>
            )}

            <div className="mb-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="table-tender-card"
                aria-pressed={tenderType === "CARD"}
                onClick={() => setTenderType("CARD")}
                className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                  tenderType === "CARD" ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
                }`}
              >
                Card
              </button>
              <button
                type="button"
                data-testid="table-tender-cash"
                aria-pressed={tenderType === "CASH"}
                onClick={() => setTenderType("CASH")}
                className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                  tenderType === "CASH" ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
                }`}
              >
                Cash
              </button>
            </div>

            {tenderType === "CASH" && (
              <div className="mb-2">
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="Amount tendered"
                  data-testid="table-amount-tendered-input"
                  value={amountTendered}
                  onChange={(e) => setAmountTendered(e.target.value)}
                  className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-transparent px-3 py-2 text-sm text-[var(--pos-text)]"
                />
                {changeDue !== null && (
                  <p className="mt-1 text-sm text-[var(--pos-text-muted)]" data-testid="table-change-due">
                    Change due: ${Math.max(changeDue, 0).toFixed(2)}
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="table-void-button"
                onClick={handleVoid}
                className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-3 font-semibold text-[var(--pos-text)]"
              >
                Void Tab
              </button>
              <button
                type="button"
                data-testid="table-charge-button"
                disabled={charging}
                onClick={tenderType === "CASH" ? handleCashCheckout : handleCharge}
                className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-3 font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40"
              >
                {charging ? "Charging..." : `${tenderType === "CASH" ? "Cash" : "Charge"} $${grandTotal.toFixed(2)}`}
              </button>
            </div>

            <label className="mt-2 flex items-center gap-2 text-xs text-[var(--pos-text-muted)]">
              <input type="checkbox" checked={restoreVolume} onChange={(e) => setRestoreVolume(e.target.checked)} />
              Restore tap volume on void
            </label>
          </>
        )}

        {tab.status === "AWAITING_TIP" && (
          <>
            <p className="mb-2 text-xs text-[var(--pos-text-muted)]" data-testid="awaiting-tip-note">
              Waiting on a written-in tip — settle it from Settle Card Tips, or void this tab if it shouldn't be charged.
            </p>
            <button
              type="button"
              data-testid="table-void-button"
              onClick={handleVoid}
              className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-3 font-semibold text-[var(--pos-text)]"
            >
              Void Tab
            </button>
            <label className="mt-2 flex items-center gap-2 text-xs text-[var(--pos-text-muted)]">
              <input type="checkbox" checked={restoreVolume} onChange={(e) => setRestoreVolume(e.target.checked)} />
              Restore tap volume on void
            </label>
          </>
        )}

        {tab.status === "PAID" && capturedTransactions.length > 0 && (
          <div className="space-y-2">
            {capturedTransactions.map((txn) => (
              <button
                key={txn.id}
                type="button"
                data-testid={`table-refund-button-${txn.id}`}
                onClick={() => handleRefund(txn.id)}
                className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm font-semibold text-[var(--pos-text)]"
              >
                Refund ${Number(txn.amount).toFixed(2)}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
