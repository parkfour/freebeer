// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { computeTotal } from "../lib/billing";
import { formatHoursAwaitingTip, hoursAwaitingTip, isStaleAwaitingTip } from "../lib/awaitingTip";
import type { Tab } from "../types";

/**
 * Batch settlement worklist for the dual-receipt (non-touch card
 * checkout) flow's written-in tips (CheckoutKiosk.tsx's paper
 * counterpart, see routes/tabs.ts's dual-receipt-checkout doc comment).
 * Deliberately its own top-level action (opened from HeaderBar), not a
 * step inside CashDrawerPanel — real bar/restaurant POS systems settle
 * card batches independently of the cash till's per-shift open/close
 * cycle, and gating this on till close forced a settlement at every
 * shift change rather than once staff actually gets to it. Staff can
 * open this and clear it whenever, with no boundary at all.
 */
export function SettleCardTipsModal() {
  const isOpen = useStore((s) => s.settleCardTipsOpen);
  const close = useStore((s) => s.closeSettleCardTips);

  const [pendingTabs, setPendingTabs] = useState<Tab[]>([]);
  const [tipInputs, setTipInputs] = useState<Record<string, string>>({});
  const [settlingTabId, setSettlingTabId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    api.listAwaitingTipTabs().then(setPendingTabs).catch(() => setPendingTabs([]));
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleSettle(tabId: string) {
    const amount = Number(tipInputs[tabId] || "0");
    if (!Number.isFinite(amount) || amount < 0) {
      setError("Enter a valid tip amount (0 is fine for no tip).");
      return;
    }
    setSettlingTabId(tabId);
    setError(null);
    try {
      await api.settleWrittenTip(tabId, amount);
      setTipInputs((prev) => {
        const next = { ...prev };
        delete next[tabId];
        return next;
      });
      const remaining = await api.listAwaitingTipTabs();
      setPendingTabs(remaining);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to settle tip.");
    } finally {
      setSettlingTabId(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settle Card Tips"
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
      onClick={close}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-[var(--pos-radius)] border
          border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">Settle Card Tips</h2>
          <button type="button" onClick={close} aria-label="Close">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>

        {error && (
          <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
            {error}
          </p>
        )}

        {pendingTabs.length === 0 ? (
          <p className="text-sm text-[var(--pos-text-muted)]" data-testid="settle-card-tips-empty">
            No tabs are waiting on a written-in tip right now.
          </p>
        ) : (
          <>
            <p className="mb-2 text-xs font-semibold text-[var(--pos-text-muted)]">
              {pendingTabs.length} tab{pendingTabs.length === 1 ? "" : "s"} awaiting a written-in tip
            </p>
            <ul className="space-y-2">
              {[...pendingTabs]
                .sort((a, b) => hoursAwaitingTip(b) - hoursAwaitingTip(a))
                .map((tab) => {
                const { total } = computeTotal(tab.orderItems);
                const stale = isStaleAwaitingTip(tab);
                return (
                  <li
                    key={tab.id}
                    data-testid={`pending-tip-row-${tab.id}`}
                    className={`rounded-[var(--pos-radius)] border p-2 text-sm ${
                      stale ? "border-red-500/60" : "border-[var(--pos-surface-border)]"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-semibold text-[var(--pos-text)]">{tab.tabName}</span>
                      <span className="text-xs text-[var(--pos-text-muted)]">
                        #{tab.id.slice(0, 8).toUpperCase()} · ${total.toFixed(2)}
                      </span>
                    </div>
                    <p
                      className={`mb-1 text-xs ${stale ? "font-semibold text-[var(--pos-danger)]" : "text-[var(--pos-text-muted)]"}`}
                      data-testid={`pending-tip-age-${tab.id}`}
                    >
                      Waiting {formatHoursAwaitingTip(hoursAwaitingTip(tab))}
                      {stale ? " — settle soon, the card hold may expire" : ""}
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={0}
                        step={0.01}
                        placeholder="Written-in tip"
                        data-testid={`pending-tip-input-${tab.id}`}
                        value={tipInputs[tab.id] ?? ""}
                        onChange={(e) => setTipInputs((prev) => ({ ...prev, [tab.id]: e.target.value }))}
                        className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                          bg-[var(--pos-bg)] px-2 py-1.5 text-sm text-[var(--pos-text)]"
                      />
                      <button
                        type="button"
                        data-testid={`pending-tip-settle-${tab.id}`}
                        disabled={settlingTabId === tab.id}
                        onClick={() => handleSettle(tab.id)}
                        className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5
                          text-xs font-semibold text-[var(--pos-text)] disabled:opacity-40"
                      >
                        {settlingTabId === tab.id ? "..." : "Settle"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
