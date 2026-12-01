// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { DiscountedPrice } from "./DiscountedPrice";

const POUR_SIZE_TYPE_ORDER = ["FLIGHT", "QUARTER_POUR", "HALF_POUR", "FULL_POUR", "CROWLER", "GROWLER"];
function pourOrderRank(pourSizeType: string | null | undefined): number {
  const rank = pourSizeType ? POUR_SIZE_TYPE_ORDER.indexOf(pourSizeType) : -1;
  return rank === -1 ? POUR_SIZE_TYPE_ORDER.length : rank;
}

export function PourSizeModal() {
  const pourSizeTapId = useStore((s) => s.pourSizeTapId);
  const closePourSizeModal = useStore((s) => s.closePourSizeModal);
  const taps = useStore((s) => s.taps);
  const items = useStore((s) => s.items);
  const selectedTabId = useStore((s) => s.selectedTabId);
  const [error, setError] = useState<string | null>(null);

  if (!pourSizeTapId) return null;

  const tap = taps.find((t) => t.id === pourSizeTapId);
  if (!tap) return null;

  const variants = items
    .flatMap((item) => item.variants)
    .filter((v) => v.associatedTapId === pourSizeTapId)
    .sort((a, b) => pourOrderRank(a.pourSizeType) - pourOrderRank(b.pourSizeType));

  function close() {
    setError(null);
    closePourSizeModal();
  }

  async function handleSelect(variantId: string) {
    if (!selectedTabId) return;
    try {
      await api.addOrderItems(selectedTabId, [variantId]);
      close();
    } catch (err) {
      // e.g. the keg ran dry or the tab closed: say so, keep the modal open
      setError(err instanceof Error ? err.message : "Couldn't add that pour.");
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select pour size"
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
      onClick={close}
    >
      <div
        className="w-full max-w-md rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">{tap.beerName}</h2>
          <button type="button" onClick={close} aria-label="Close">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>

        {!selectedTabId && (
          <p className="mb-3 text-sm text-[var(--pos-accent)]">Select or open a tab first.</p>
        )}

        {error && <p className="mb-3 text-sm text-[var(--pos-danger)]">{error}</p>}

        <div className="grid grid-cols-1 gap-3">
          {variants.map((variant) => (
            <button
              key={variant.id}
              type="button"
              disabled={!selectedTabId}
              onClick={() => handleSelect(variant.id)}
              className="flex items-center justify-between rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                bg-[var(--pos-bg)] px-4 py-3 text-left hover:border-[var(--pos-accent)] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span className="font-semibold text-[var(--pos-text)]">{variant.name}</span>
              <DiscountedPrice price={variant.price} originalPrice={variant.originalPrice} ruleName={variant.ruleName} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
