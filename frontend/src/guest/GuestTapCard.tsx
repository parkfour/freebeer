// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { FluidLevelBar } from "../components/FluidLevelBar";
import { useGuestStore } from "../store/useGuestStore";
import type { Tap } from "../types";

export function GuestTapCard({ tap }: { tap: Tap }) {
  const openPourModal = useGuestStore((s) => s.openPourModal);
  const tab = useGuestStore((s) => s.tab);
  const empty = tap.remainingOz <= 0;

  return (
    <button
      type="button"
      data-testid={`guest-tap-${tap.tapNumber}`}
      disabled={empty || !tab}
      onClick={() => openPourModal(tap.id)}
      className="flex w-full flex-col gap-2 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
        bg-[var(--pos-surface)] p-4 text-left shadow-[var(--pos-shadow)]
        active:scale-[0.98] transition-transform disabled:opacity-40"
    >
      <div className="flex items-center justify-between">
        <span className="text-lg font-[var(--pos-font-weight)] text-[var(--pos-text)]">{tap.beerName}</span>
        <span className="text-xs font-semibold text-[var(--pos-text-muted)]">{tap.abv.toFixed(1)}% ABV</span>
      </div>
      {tap.discounted && (
        <span
          data-testid={`guest-tap-${tap.tapNumber}-discount-badge`}
          className="inline-flex w-fit items-center rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--pos-warning)]"
        >
          Discounted
        </span>
      )}
      <span className="text-sm text-[var(--pos-text-muted)]">{tap.style}</span>
      {tap.description && (
        <span className="text-sm text-[var(--pos-text-muted)]" data-testid={`guest-tap-${tap.tapNumber}-description`}>
          {tap.description}
        </span>
      )}
      <FluidLevelBar remainingOz={tap.remainingOz} kegCapacityOz={tap.kegCapacityOz} />
    </button>
  );
}
