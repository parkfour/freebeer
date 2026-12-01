// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { useGuestStore } from "../store/useGuestStore";
import { getOfflineQueueService } from "./offlineQueue";
import { DiscountedPrice } from "../components/DiscountedPrice";
import type { Item } from "../types";

/**
 * Merch/food/can-bottle counterpart to GuestTapCard — no pour-size
 * concept here (no keg volume to track), so each variant is directly
 * tappable rather than opening a modal. Goes through the same
 * offline-queue-aware submission path as GuestPourModal.handleSelect so
 * a Wi-Fi drop queues these orders exactly the same way drink orders do.
 */
export function GuestItemCard({ item }: { item: Item }) {
  const tab = useGuestStore((s) => s.tab);
  const appendGuestOrderRequests = useGuestStore((s) => s.appendGuestOrderRequests);
  const [submittingVariantId, setSubmittingVariantId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSelect(variantId: string) {
    if (!tab) return;
    setSubmittingVariantId(variantId);
    setError(null);
    try {
      const requests = await getOfflineQueueService().submitOrEnqueue(tab.id, [variantId]);
      if (requests) {
        appendGuestOrderRequests(tab.id, requests);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't submit that order.");
    } finally {
      setSubmittingVariantId(null);
    }
  }

  return (
    <div
      data-testid={`guest-item-${item.id}`}
      className="flex w-full flex-col gap-2 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
        bg-[var(--pos-surface)] p-4 shadow-[var(--pos-shadow)]"
    >
      <span className="text-lg font-[var(--pos-font-weight)] text-[var(--pos-text)]">{item.name}</span>
      {item.description && (
        <span className="text-sm text-[var(--pos-text-muted)]" data-testid={`guest-item-${item.id}-description`}>
          {item.description}
        </span>
      )}

      <div className="flex flex-col gap-1.5">
        {item.variants.map((variant) => (
          <button
            key={variant.id}
            type="button"
            data-testid={`guest-item-variant-${variant.id}`}
            disabled={!tab || submittingVariantId === variant.id}
            onClick={() => handleSelect(variant.id)}
            className="flex items-center justify-between rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
              bg-[var(--pos-bg)] px-3 py-3 text-left active:border-[var(--pos-accent)] disabled:opacity-40"
          >
            <span className="text-sm text-[var(--pos-text)]">{variant.name}</span>
            <DiscountedPrice price={variant.price} originalPrice={variant.originalPrice} ruleName={variant.ruleName} />
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-[var(--pos-danger)]">{error}</p>}
    </div>
  );
}
