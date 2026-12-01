// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useStore } from "../store/useStore";

/** Manager Settings -> Menu & Categories: launches the Toast import and Taxes modals. */
export function CatalogView() {
  const openToastImport = useStore((s) => s.openToastImport);
  const openTaxCategories = useStore((s) => s.openTaxCategories);

  return (
    <div className="max-w-xl">
      <h2 className="mb-5 text-lg font-bold text-[var(--pos-text)]">Menu &amp; Categories</h2>

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Menu Catalog</p>
      <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
        A one-time (or occasional) bootstrap of the item catalog from a Toast POS export — not the ongoing way to
        configure pour sizes, that's Tap Setup.
      </p>
      <button
        type="button"
        data-testid="open-toast-import"
        onClick={openToastImport}
        className="mb-5 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-4 py-2 text-sm
          font-semibold text-[var(--pos-text)] hover:border-[var(--pos-accent)]"
      >
        Import Menu (Toast CSV)
      </button>

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Taxes</p>
      <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
        Every tax you charge (state, city, liquor, a landlord levy...), the categories that bundle them (beer, food,
        merch, or whatever your jurisdiction needs) and which category each menu item is in.
      </p>
      <button
        type="button"
        data-testid="open-tax-categories"
        onClick={openTaxCategories}
        className="w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-4 py-2 text-sm
          font-semibold text-[var(--pos-text)] hover:border-[var(--pos-accent)]"
      >
        Taxes & Tax Categories
      </button>
    </div>
  );
}
