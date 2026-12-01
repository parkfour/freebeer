// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Beer, Package, ShoppingBag, UtensilsCrossed } from "lucide-react";
import type { ItemCategory } from "../types";
import { useStore } from "../store/useStore";

const CATEGORIES: { key: ItemCategory; label: string; icon: typeof Beer }[] = [
  { key: "DRAFT", label: "Drafts", icon: Beer },
  { key: "CAN_BOTTLE", label: "Cans / Packaged", icon: Package },
  { key: "MERCH", label: "Merch", icon: ShoppingBag },
  { key: "FOOD", label: "Food", icon: UtensilsCrossed },
];

/**
 * The category switcher — same data, same useStore hooks, same
 * data-testids regardless of orientation. Layout presets (PresetToast /
 * PresetSquare) pick the orientation; this component never duplicates
 * the category-switching logic itself (Phase 3.7 rule: layouts must
 * share application logic, not fork it).
 */
export function LeftNav({ orientation = "vertical" }: { orientation?: "vertical" | "horizontal" }) {
  const activeCategory = useStore((s) => s.activeCategory);
  const setActiveCategory = useStore((s) => s.setActiveCategory);

  const vertical = orientation === "vertical";

  return (
    <nav
      data-testid="category-nav"
      data-orientation={orientation}
      className={
        vertical
          ? "flex w-24 flex-col gap-2 border-r border-[var(--pos-surface-border)] bg-[var(--pos-bg)] p-2 sm:w-32"
          : "flex w-full flex-row gap-2 border-b border-[var(--pos-surface-border)] bg-[var(--pos-bg)] p-2"
      }
    >
      {CATEGORIES.map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          type="button"
          data-testid={`nav-category-${key}`}
          onClick={() => setActiveCategory(key)}
          className={`flex items-center gap-1 font-semibold transition-colors rounded-[var(--pos-radius)]
            ${vertical ? "flex-col p-3 text-xs" : "flex-1 justify-center p-3 text-sm"}
            ${
              activeCategory === key
                ? "bg-[var(--pos-accent)] text-[var(--pos-accent-contrast)]"
                : "text-[var(--pos-text-muted)] hover:bg-[var(--pos-surface)]"
            }`}
        >
          <Icon size={vertical ? 22 : 18} />
          {label}
        </button>
      ))}
    </nav>
  );
}
