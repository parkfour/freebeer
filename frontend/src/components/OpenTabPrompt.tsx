// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Tab } from "../types";

/**
 * Shown when tapping an empty tile on FloorMap.tsx, or the New Tab
 * button when the venue runs "just tabs" (kind "walkup", no number) — replaces the old
 * silent auto-naming. Always lets staff edit the name/description; when
 * the owner's tabOpenPolicy (Manager Settings -> Tab opening) is
 * CARD_FOR_ID or CARD_PREAUTH, also offers a card-capture step before
 * opening. A declined/failed capture is never blocking — "Open Without
 * Card" always works, matching the ordinary NAME_ONLY flow.
 */
export function OpenTabPrompt({
  kind,
  number,
  defaultName,
  onDone,
  onCancel,
}: {
  kind: "table" | "seat" | "walkup";
  number?: number;
  defaultName: string;
  onDone: (tab: Tab) => void;
  onCancel: () => void;
}) {
  const featureFlags = useStore((s) => s.featureFlags);
  const [name, setName] = useState(defaultName);
  const [tab, setTab] = useState<Tab | null>(null);
  const [cardLastFour, setCardLastFour] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  // Tracked separately from cardLastFour/cardError — a real terminal can
  // succeed without returning cardLastFour at all (seen live against a
  // Square Terminal sandbox transaction), which would otherwise leave
  // this stuck showing the capture step forever with no way to proceed.
  const [captureAttempted, setCaptureAttempted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const policy = featureFlags?.tabOpenPolicy ?? "NAME_ONLY";
  const requiresCard = policy === "CARD_FOR_ID" || policy === "CARD_PREAUTH";
  // CARD_FOR_ID uses a small nominal amount, not a literal $0 — verified
  // live against a real Square Terminal sandbox: Square's own API rejects
  // amount_money.amount === 0 ("amount must be > 0"), so a true zero-dollar
  // "verification" auth isn't universally supported. $1 matches the common
  // real-world convention for a card-verification hold (gas pumps, car
  // rentals, hotels). This transaction is still never captured/reused —
  // see ActiveBillSidebar/TableTabView's tabOpenPolicy-based check for how
  // checkout tells this apart from a real CARD_PREAUTH hold.
  const preauthAmount = policy === "CARD_PREAUTH" ? Number(featureFlags?.tabOpenPreauthAmount ?? 0) : 1;
  const captureLabel = policy === "CARD_PREAUTH" ? `Preauth $${preauthAmount.toFixed(2)}` : "Capture Card ($1 verification hold)";
  const cardStepDone = captureAttempted;

  async function ensureTabCreated(): Promise<Tab> {
    if (tab) return tab;
    const created =
      kind === "table"
        ? await api.createTab(name, undefined, number)
        : kind === "seat"
          ? await api.createTab(name, undefined, undefined, number)
          : await api.createTab(name);
    setTab(created);
    return created;
  }

  async function handleCaptureCard() {
    setError(null);
    setCardError(null);
    setBusy(true);
    try {
      const created = await ensureTabCreated();
      await api.preauthTab(created.id, preauthAmount, false);
      const fresh = await api.getTab(created.id);
      setTab(fresh);
      setCardLastFour(fresh.cardLastFour ?? null);
      setCaptureAttempted(true);
    } catch (err) {
      setCardError(err instanceof Error ? err.message : "Card capture failed.");
      setCaptureAttempted(true);
    } finally {
      setBusy(false);
    }
  }

  async function handleOpen() {
    setError(null);
    setBusy(true);
    try {
      const created = await ensureTabCreated();
      onDone(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open the tab.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Open Tab" className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4" onClick={onCancel}>
      <div
        className="w-full max-w-sm rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">
            {kind === "table" ? `Open Table ${number}` : kind === "seat" ? `Open Bar ${number}` : "New Tab"}
          </h2>
          <button type="button" onClick={onCancel} aria-label="Cancel">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>

        {error && (
          <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
            {error}
          </p>
        )}

        <label className="mb-4 block text-xs font-semibold text-[var(--pos-text-muted)]">
          Name / description
          <input
            type="text"
            data-testid="open-tab-name-input"
            value={name}
            autoFocus={kind === "walkup"}
            placeholder={kind === "walkup" ? "e.g. Sarah, red hat" : undefined}
            disabled={tab !== null}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
              px-3 py-2 text-sm text-[var(--pos-text)] disabled:opacity-60"
          />
        </label>

        {requiresCard && !cardStepDone && (
          <div className="mb-4 space-y-2">
            <button
              type="button"
              data-testid="open-tab-capture-card"
              disabled={busy || !name.trim()}
              onClick={handleCaptureCard}
              className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2.5 text-sm font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40"
            >
              {busy ? "Waiting for terminal..." : captureLabel}
            </button>
            <button
              type="button"
              data-testid="open-tab-skip-card"
              disabled={busy || !name.trim()}
              onClick={handleOpen}
              className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-xs font-semibold text-[var(--pos-text-muted)] disabled:opacity-40"
            >
              Open Without Card
            </button>
          </div>
        )}

        {cardLastFour && (
          <p className="mb-3 text-sm text-[var(--pos-text)]" data-testid="open-tab-card-captured">
            Card on file: ****{cardLastFour}
          </p>
        )}
        {cardError && (
          <p role="alert" className="mb-3 text-sm text-[var(--pos-warning)]" data-testid="open-tab-card-error">
            {cardError} — you can still open the tab without a card on file.
          </p>
        )}
        {captureAttempted && !cardLastFour && !cardError && (
          <p className="mb-3 text-sm text-[var(--pos-text)]" data-testid="open-tab-card-captured-no-number">
            Card captured — the terminal didn't return a card number to display.
          </p>
        )}

        {(!requiresCard || cardStepDone) && (
          <button
            type="button"
            data-testid="open-tab-confirm"
            disabled={busy || !name.trim()}
            onClick={handleOpen}
            className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2.5 text-sm font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40"
          >
            {busy ? "Opening..." : "Open Tab"}
          </button>
        )}
      </div>
    </div>
  );
}
