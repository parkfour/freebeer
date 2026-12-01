// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Pencil } from "lucide-react";
import type { Tap } from "../types";
import { FluidLevelBar } from "./FluidLevelBar";
import { useStore } from "../store/useStore";

export function TapButton({ tap }: { tap: Tap }) {
  const openPourSizeModal = useStore((s) => s.openPourSizeModal);
  const openEditTap = useStore((s) => s.openEditTap);
  const empty = tap.remainingOz <= 0;

  return (
    <button
      type="button"
      data-testid={`tap-button-${tap.tapNumber}`}
      disabled={empty || !tap.active}
      onClick={() => openPourSizeModal(tap.id)}
      className="relative flex flex-col gap-2 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
        bg-[var(--pos-surface)] p-4 text-left shadow-[var(--pos-shadow)]
        active:scale-[0.98] transition-transform
        hover:border-[var(--pos-accent)] disabled:opacity-40 disabled:cursor-not-allowed
        focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pos-accent)]"
    >
      <span
        role="button"
        tabIndex={0}
        aria-label={`Edit ${tap.beerName}`}
        data-testid={`tap-button-${tap.tapNumber}-edit`}
        onClick={(e) => {
          e.stopPropagation();
          openEditTap(tap.id);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.stopPropagation();
            e.preventDefault();
            openEditTap(tap.id);
          }
        }}
        className="absolute right-2 top-2 rounded-full p-1.5 text-[var(--pos-text-muted)] hover:bg-[var(--pos-bg)] hover:text-[var(--pos-text)]"
      >
        <Pencil size={14} />
      </span>
      <div className="flex items-center justify-between pr-6">
        <span className="text-xs font-semibold text-[var(--pos-text-muted)]">TAP {tap.tapNumber}</span>
        <span className="text-xs font-semibold text-[var(--pos-text-muted)]">{tap.abv.toFixed(1)}% ABV</span>
      </div>
      {tap.discounted && (
        <span
          data-testid={`tap-button-${tap.tapNumber}-discount-badge`}
          className="inline-flex w-fit items-center rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--pos-warning)]"
        >
          Discounted
        </span>
      )}
      <span className="text-lg font-[var(--pos-font-weight)] text-[var(--pos-text)] leading-tight">{tap.beerName}</span>
      <span className="text-sm text-[var(--pos-text-muted)]">{tap.style}</span>
      <FluidLevelBar remainingOz={tap.remainingOz} kegCapacityOz={tap.kegCapacityOz} />
      <span className="text-xs text-[var(--pos-text-muted)]">
        {Math.round(tap.remainingOz)} / {Math.round(tap.kegCapacityOz)} oz
      </span>
      {tap.internalNotes && (
        <span className="text-xs italic text-[var(--pos-warning)]" data-testid={`tap-button-${tap.tapNumber}-internal-notes`}>
          {tap.internalNotes}
        </span>
      )}
    </button>
  );
}
