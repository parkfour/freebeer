// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { Settings2, X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";

/**
 * The shared till: open with a starting float, watch it while it's open,
 * drop/paid-in (routine, self-reported name), paid-out/no-sale
 * (privileged — the two loss-prevention-sensitive movements), and close
 * with a counted amount to see over/short. One session for the whole
 * venue (see CashDrawerSession's schema doc comment) — this panel is
 * always either "open the till" or "manage the one open till", never a
 * picker between several.
 */
export function CashDrawerPanel() {
  const isOpen = useStore((s) => s.cashDrawerPanelOpen);
  const close = useStore((s) => s.closeCashDrawerPanel);
  const openSetup = useStore((s) => s.openCashDrawerSetup);
  const session = useStore((s) => s.currentCashDrawerSession);
  const setSession = useStore((s) => s.setCurrentCashDrawerSession);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [startingFloat, setStartingFloat] = useState("");
  const [staffName, setStaffName] = useState("");
  const [dropAmount, setDropAmount] = useState("");
  const [paidInAmount, setPaidInAmount] = useState("");
  const [paidOutAmount, setPaidOutAmount] = useState("");
  const [paidOutNote, setPaidOutNote] = useState("");
  const [noSaleNote, setNoSaleNote] = useState("");
  const [countedAmount, setCountedAmount] = useState("");
  const [closedSummary, setClosedSummary] = useState<{ expected: number; counted: number; overShort: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  async function handleOpen() {
    // Blank must not mean $0: Number("") is 0, so an untouched field would
    // otherwise open the till with no float without anyone deciding that.
    const float = Number(startingFloat);
    if (startingFloat.trim() === "" || !Number.isFinite(float) || float < 0) {
      setError("Enter a valid starting float.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const opened = await api.openCashDrawerSession(float, staffName || undefined);
      setSession(opened);
      setStartingFloat("");
      setStaffName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open till.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDrop() {
    if (!session) return;
    const amount = Number(dropAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a valid drop amount.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.recordCashDrawerDrop(session.id, amount);
      setDropAmount("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record drop.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePaidIn() {
    if (!session) return;
    const amount = Number(paidInAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a valid paid-in amount.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.recordCashDrawerPaidIn(session.id, amount);
      setPaidInAmount("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record paid-in.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePaidOut() {
    if (!session) return;
    const amount = Number(paidOutAmount);
    if (!Number.isFinite(amount) || amount <= 0 || !paidOutNote) {
      setError("Enter a valid amount and a note for a paid-out.");
      return;
    }
    setError(null);
    try {
      await requestAction("Cash drawer paid-out", async (creds) => {
        await api.recordCashDrawerPaidOut(session.id, amount, paidOutNote, creds);
        setPaidOutAmount("");
        setPaidOutNote("");
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  async function handleNoSale() {
    if (!session) return;
    if (!noSaleNote) {
      setError("Enter a note explaining the no-sale open.");
      return;
    }
    setError(null);
    try {
      await requestAction("Cash drawer no-sale", async (creds) => {
        await api.recordCashDrawerNoSale(session.id, noSaleNote, creds);
        setNoSaleNote("");
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  async function handleClose() {
    if (!session) return;
    // Blank must not mean $0 here either: it would close the till and
    // record the entire expected amount as short.
    const counted = Number(countedAmount);
    if (countedAmount.trim() === "" || !Number.isFinite(counted) || counted < 0) {
      setError("Enter a valid counted amount.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const closed = await api.closeCashDrawerSession(session.id, counted, staffName || undefined);
      setClosedSummary({
        expected: Number(closed.expectedAmount),
        counted: Number(closed.countedAmount),
        overShort: Number(closed.overShort),
      });
      setSession(null);
      setCountedAmount("");
      setStaffName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to close till.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {privilegedActionModal}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cash Drawer"
        className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
        onClick={close}
      >
        <div
          className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-[var(--pos-radius)] border
            border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--pos-text)]">Cash Drawer</h2>
            <div className="flex items-center gap-2">
              <button type="button" data-testid="cash-drawer-open-setup" onClick={openSetup} aria-label="Configure drawer hardware">
                <Settings2 size={18} className="text-[var(--pos-text-muted)]" />
              </button>
              <button type="button" onClick={close} aria-label="Close">
                <X size={20} className="text-[var(--pos-text-muted)]" />
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
              {error}
            </p>
          )}

          {closedSummary && !session && (
            <div className="mb-4 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3 text-sm">
              <p className="font-semibold text-[var(--pos-text)]">Till closed.</p>
              <p className="text-[var(--pos-text-muted)]">Expected: ${closedSummary.expected.toFixed(2)}</p>
              <p className="text-[var(--pos-text-muted)]">Counted: ${closedSummary.counted.toFixed(2)}</p>
              <p className={closedSummary.overShort === 0 ? "text-[var(--pos-success)]" : "text-[var(--pos-warning)]"} data-testid="cash-drawer-over-short">
                {closedSummary.overShort === 0
                  ? "Balanced."
                  : `${closedSummary.overShort > 0 ? "Over" : "Short"} by $${Math.abs(closedSummary.overShort).toFixed(2)}`}
              </p>
            </div>
          )}

          {!session ? (
            <div data-testid="cash-drawer-open-form">
              <p className="mb-3 text-xs text-[var(--pos-text-muted)]">No till is open. Enter the starting float to open one.</p>
              <label className="mb-2 block text-xs font-semibold text-[var(--pos-text-muted)]">
                Starting float
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  data-testid="cash-drawer-starting-float"
                  value={startingFloat}
                  onChange={(e) => setStartingFloat(e.target.value)}
                  className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                    bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                />
              </label>
              <label className="mb-4 block text-xs font-semibold text-[var(--pos-text-muted)]">
                Your name (optional)
                <input
                  type="text"
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                    bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                />
              </label>
              <button
                type="button"
                data-testid="cash-drawer-open-button"
                disabled={busy}
                onClick={handleOpen}
                className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2 text-sm font-bold
                  text-[var(--pos-accent-contrast)] disabled:opacity-40"
              >
                Open Till
              </button>
            </div>
          ) : (
            <div data-testid="cash-drawer-open-session">
              <div className="mb-4 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3 text-sm">
                <p className="text-[var(--pos-text)]">
                  Till open{session.staffName ? ` — opened by ${session.staffName}` : ""}
                </p>
                <p className="text-[var(--pos-text-muted)]">Starting float: ${Number(session.startingFloat).toFixed(2)}</p>
              </div>

              <div className="mb-4 grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--pos-text-muted)]">
                    Drop amount
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      data-testid="cash-drawer-drop-amount"
                      value={dropAmount}
                      onChange={(e) => setDropAmount(e.target.value)}
                      className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                        bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                    />
                  </label>
                  <button
                    type="button"
                    data-testid="cash-drawer-drop-button"
                    disabled={busy}
                    onClick={handleDrop}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-1.5
                      text-xs font-semibold text-[var(--pos-text)] disabled:opacity-40"
                  >
                    Record Drop
                  </button>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[var(--pos-text-muted)]">
                    Paid-in amount
                    <input
                      type="number"
                      min={0}
                      step={0.01}
                      data-testid="cash-drawer-paid-in-amount"
                      value={paidInAmount}
                      onChange={(e) => setPaidInAmount(e.target.value)}
                      className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                        bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                    />
                  </label>
                  <button
                    type="button"
                    data-testid="cash-drawer-paid-in-button"
                    disabled={busy}
                    onClick={handlePaidIn}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-1.5
                      text-xs font-semibold text-[var(--pos-text)] disabled:opacity-40"
                  >
                    Record Paid-In
                  </button>
                </div>
              </div>

              <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Paid-out (requires manager)</p>
              <div className="mb-3 flex gap-2">
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  placeholder="Amount"
                  data-testid="cash-drawer-paid-out-amount"
                  value={paidOutAmount}
                  onChange={(e) => setPaidOutAmount(e.target.value)}
                  className="w-20 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                    px-2 py-2 text-sm text-[var(--pos-text)]"
                />
                <input
                  type="text"
                  placeholder="Reason"
                  data-testid="cash-drawer-paid-out-note"
                  value={paidOutNote}
                  onChange={(e) => setPaidOutNote(e.target.value)}
                  className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                    px-2 py-2 text-sm text-[var(--pos-text)]"
                />
                <button
                  type="button"
                  data-testid="cash-drawer-paid-out-button"
                  onClick={handlePaidOut}
                  className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2 text-xs
                    font-semibold text-[var(--pos-text)]"
                >
                  Paid-Out
                </button>
              </div>

              <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">No-sale open (requires manager)</p>
              <div className="mb-4 flex gap-2">
                <input
                  type="text"
                  placeholder="Reason"
                  data-testid="cash-drawer-no-sale-note"
                  value={noSaleNote}
                  onChange={(e) => setNoSaleNote(e.target.value)}
                  className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                    px-2 py-2 text-sm text-[var(--pos-text)]"
                />
                <button
                  type="button"
                  data-testid="cash-drawer-no-sale-button"
                  onClick={handleNoSale}
                  className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2 text-xs
                    font-semibold text-[var(--pos-text)]"
                >
                  No-Sale
                </button>
              </div>

              <div className="border-t border-[var(--pos-surface-border)] pt-3">
                <label className="mb-2 block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Counted amount (to close till)
                  <input
                    type="number"
                    min={0}
                    step={0.01}
                    data-testid="cash-drawer-counted-amount"
                    value={countedAmount}
                    onChange={(e) => setCountedAmount(e.target.value)}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                      bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
                <label className="mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Your name (optional)
                  <input
                    type="text"
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                      bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
                <button
                  type="button"
                  data-testid="cash-drawer-close-button"
                  disabled={busy}
                  onClick={handleClose}
                  className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2 text-sm font-bold
                    text-[var(--pos-accent-contrast)] disabled:opacity-40"
                >
                  Close Till
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
