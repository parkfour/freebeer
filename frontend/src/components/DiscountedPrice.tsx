// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The one price-display element every ordering surface renders through
 * (PourSizeModal, GuestPourModal, ActionGrid, TableItemList,
 * GuestItemCard) — `price` is already server-resolved (see
 * pricingRuleService.ts::resolvePrice), so this component never computes
 * a discount itself, only decides how to *show* one when originalPrice
 * is present. Kept as one shared component specifically so a discount
 * looks identical everywhere a guest or staff member might see it.
 */
export function DiscountedPrice({
  price,
  originalPrice,
  ruleName,
}: {
  price: number | string;
  originalPrice?: number | null;
  ruleName?: string | null;
}) {
  if (originalPrice == null) {
    return <span className="text-[var(--pos-text-muted)]">${Number(price).toFixed(2)}</span>;
  }
  return (
    <span className="flex flex-col items-end">
      <span className="flex items-center gap-1.5">
        <span className="text-xs text-[var(--pos-text-muted)] line-through">${Number(originalPrice).toFixed(2)}</span>
        <span className="font-semibold text-[var(--pos-warning)]">${Number(price).toFixed(2)}</span>
      </span>
      {ruleName && <span className="text-[10px] leading-tight text-[var(--pos-warning)]">{ruleName}</span>}
    </span>
  );
}
