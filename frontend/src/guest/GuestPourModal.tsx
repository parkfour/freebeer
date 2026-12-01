// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { X } from "lucide-react";
import { useGuestStore } from "../store/useGuestStore";
import { getOfflineQueueService } from "./offlineQueue";
import { DiscountedPrice } from "../components/DiscountedPrice";

const POUR_SIZE_TYPE_ORDER = ["FLIGHT", "QUARTER_POUR", "HALF_POUR", "FULL_POUR", "CROWLER", "GROWLER"];
function pourOrderRank(pourSizeType: string | null | undefined): number {
  const rank = pourSizeType ? POUR_SIZE_TYPE_ORDER.indexOf(pourSizeType) : -1;
  return rank === -1 ? POUR_SIZE_TYPE_ORDER.length : rank;
}

export function GuestPourModal() {
  const pourModalTapId = useGuestStore((s) => s.pourModalTapId);
  const closePourModal = useGuestStore((s) => s.closePourModal);
  const taps = useGuestStore((s) => s.taps);
  const items = useGuestStore((s) => s.items);
  const tab = useGuestStore((s) => s.tab);
  const appendGuestOrderRequests = useGuestStore((s) => s.appendGuestOrderRequests);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!pourModalTapId) return null;

  const tap = taps.find((t) => t.id === pourModalTapId);
  if (!tap) return null;

  const variants = items
    .flatMap((item) => item.variants)
    .filter((v) => v.associatedTapId === pourModalTapId)
    .sort((a, b) => pourOrderRank(a.pourSizeType) - pourOrderRank(b.pourSizeType));

  async function handleSelect(variantId: string) {
    if (!tab) return;
    setSubmitting(true);
    setError(null);
    try {
      // submitOrEnqueue() returns null (instead of throwing) when it had
      // to queue the order due to a genuine connectivity failure — the
      // banner (driven by the offline queue's onQueueChanged handler,
      // wired in GuestTablePage) is what tells the guest it's queued;
      // this modal just closes either way, same as a normal submission.
      const requests = await getOfflineQueueService().submitOrEnqueue(tab.id, [variantId]);
      if (requests) {
        appendGuestOrderRequests(tab.id, requests);
      }
      closePourModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't submit that order.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select pour size"
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/70 sm:items-center"
      onClick={closePourModal}
    >
      <div
        className="w-full max-w-md rounded-t-2xl border border-[var(--pos-surface-border)] bg-[var(--pos-surface)]
          p-5 sm:rounded-[var(--pos-radius)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">{tap.beerName}</h2>
          <button type="button" onClick={closePourModal} aria-label="Close">
            <X size={22} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>

        {error && <p className="mb-3 text-sm text-[var(--pos-danger)]">{error}</p>}

        <div className="grid grid-cols-1 gap-3">
          {variants.map((variant) => (
            <button
              key={variant.id}
              type="button"
              disabled={submitting}
              onClick={() => handleSelect(variant.id)}
              className="flex items-center justify-between rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
                bg-[var(--pos-bg)] px-4 py-4 text-left active:border-[var(--pos-accent)] disabled:opacity-40"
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
