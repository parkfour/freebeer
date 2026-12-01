// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { DiscountedPrice } from "../components/DiscountedPrice";

/**
 * Non-draft item picker for the table-service handheld — a flat,
 * borderless list of variant rows rather than ActionGrid's bordered
 * per-item cards. Draft beer still reuses ActionGrid/TapButton as-is
 * (see TableTabView) since a pour-size choice genuinely needs its own
 * step; a merch/food/can-bottle item doesn't, and once a server has
 * already tapped the category tab (Merch, Food, ...), wrapping its one
 * or few items in another bordered "card" with its own heading reads as
 * a redundant nested container on a phone-width screen — confirmed live
 * 2026-09-02: a category with a single item literally named the same as
 * the category ("Merch") made the duplication obvious, but the same
 * chrome felt heavy even where the names differ.
 */
export function TableItemList() {
  const activeCategory = useStore((s) => s.activeCategory);
  const items = useStore((s) => s.items);
  const selectedTabId = useStore((s) => s.selectedTabId);
  const [addingVariantId, setAddingVariantId] = useState<string | null>(null);

  const categoryItems = items.filter((item) => item.category === activeCategory);

  async function handleAdd(variantId: string) {
    if (!selectedTabId) return;
    setAddingVariantId(variantId);
    try {
      await api.addOrderItems(selectedTabId, [variantId]);
    } finally {
      setAddingVariantId(null);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto">
      {categoryItems.map((item) => (
        <div key={item.id} data-testid={`table-item-group-${item.id}`} className="border-b border-[var(--pos-surface-border)]">
          <div className="px-3 pt-3 pb-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">{item.name}</span>
            {item.description && <p className="text-xs text-[var(--pos-text-muted)]">{item.description}</p>}
            {item.internalNotes && (
              <p className="text-xs italic text-[var(--pos-warning)]" data-testid={`table-item-group-${item.id}-internal-notes`}>
                {item.internalNotes}
              </p>
            )}
          </div>
          {item.variants.map((variant) => (
            <button
              key={variant.id}
              type="button"
              data-testid={`table-item-variant-${variant.id}`}
              disabled={!selectedTabId || addingVariantId === variant.id}
              onClick={() => handleAdd(variant.id)}
              className="flex w-full items-center justify-between px-3 py-3 text-left active:bg-[var(--pos-surface)] disabled:opacity-40"
            >
              <span className="text-[var(--pos-text)]">{variant.name}</span>
              <DiscountedPrice price={variant.price} originalPrice={variant.originalPrice} ruleName={variant.ruleName} />
            </button>
          ))}
        </div>
      ))}
      {categoryItems.length === 0 && (
        <p className="p-4 text-center text-sm text-[var(--pos-text-muted)]">Nothing in this category yet.</p>
      )}
    </div>
  );
}
