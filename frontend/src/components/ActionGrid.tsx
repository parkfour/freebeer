// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { GlassWater, Pencil } from "lucide-react";
import { useStore } from "../store/useStore";
import { TapButton } from "./TapButton";
import { DiscountedPrice } from "./DiscountedPrice";
import { api } from "../lib/api";

export function ActionGrid() {
  const activeCategory = useStore((s) => s.activeCategory);
  const taps = useStore((s) => s.taps);
  const items = useStore((s) => s.items);
  const selectedTabId = useStore((s) => s.selectedTabId);
  const openFlightBuilder = useStore((s) => s.openFlightBuilder);
  const openEditItem = useStore((s) => s.openEditItem);
  const featureFlags = useStore((s) => s.featureFlags);

  if (activeCategory === "DRAFT") {
    return (
      <div className="flex-1 overflow-y-auto p-4">
        {featureFlags?.flightsEnabled !== false && (
          <button
            type="button"
            data-testid="open-flight-builder"
            onClick={openFlightBuilder}
            className="mb-4 flex items-center gap-2 rounded-[var(--pos-radius-control)] border border-[var(--pos-accent)] px-4 py-2
              font-semibold text-[var(--pos-accent)] hover:bg-[var(--pos-accent)]/10"
          >
            <GlassWater size={18} />
            Build a Flight
          </button>
        )}
        <div className="grid grid-cols-2 gap-[var(--pos-grid-gap)] sm:grid-cols-3 xl:grid-cols-4">
          {taps.map((tap) => (
            <TapButton key={tap.id} tap={tap} />
          ))}
        </div>
      </div>
    );
  }

  const categoryItems = items.filter((item) => item.category === activeCategory);

  async function handleVariantClick(variantId: string) {
    if (!selectedTabId) return;
    await api.addOrderItems(selectedTabId, [variantId]);
  }

  return (
    <div className="flex-1 overflow-y-auto p-4">
      <div className="grid grid-cols-2 gap-[var(--pos-grid-gap)] sm:grid-cols-3 xl:grid-cols-4">
        {categoryItems.map((item) => (
          <div
            key={item.id}
            data-testid={`item-card-${item.id}`}
            className="relative flex flex-col gap-2 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
              bg-[var(--pos-surface)] p-4 shadow-[var(--pos-shadow)] font-[var(--pos-font-weight)]"
          >
            <button
              type="button"
              aria-label={`Edit ${item.name}`}
              data-testid={`item-card-${item.id}-edit`}
              onClick={() => openEditItem(item.id)}
              className="absolute right-2 top-2 rounded-full p-1.5 text-[var(--pos-text-muted)] hover:bg-[var(--pos-bg)] hover:text-[var(--pos-text)]"
            >
              <Pencil size={14} />
            </button>

            <span className="pr-6 font-bold text-[var(--pos-text)]">{item.name}</span>
            {item.description && (
              <span className="text-xs text-[var(--pos-text-muted)]">{item.description}</span>
            )}
            {item.internalNotes && (
              <span className="text-xs italic text-[var(--pos-warning)]" data-testid={`item-card-${item.id}-internal-notes`}>
                {item.internalNotes}
              </span>
            )}

            <div className="flex flex-col gap-1.5">
              {item.variants.map((variant) => (
                <button
                  key={variant.id}
                  type="button"
                  disabled={!selectedTabId}
                  onClick={() => handleVariantClick(variant.id)}
                  className="flex items-center justify-between rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                    bg-[var(--pos-bg)] px-3 py-2 text-left hover:border-[var(--pos-accent)] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="text-sm text-[var(--pos-text-muted)]">{variant.name}</span>
                  <DiscountedPrice price={variant.price} originalPrice={variant.originalPrice} ruleName={variant.ruleName} />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
