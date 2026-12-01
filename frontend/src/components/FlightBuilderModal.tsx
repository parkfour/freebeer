// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { X } from "lucide-react";
import { MAX_FLIGHT_SELECTIONS, useStore } from "../store/useStore";
import { api } from "../lib/api";

export function FlightBuilderModal() {
  const flightBuilderOpen = useStore((s) => s.flightBuilderOpen);
  const closeFlightBuilder = useStore((s) => s.closeFlightBuilder);
  const taps = useStore((s) => s.taps);
  const items = useStore((s) => s.items);
  const flightSelectedTapIds = useStore((s) => s.flightSelectedTapIds);
  const toggleFlightBeer = useStore((s) => s.toggleFlightBeer);
  const selectedTabId = useStore((s) => s.selectedTabId);

  if (!flightBuilderOpen) return null;

  const pourableTaps = taps.filter((t) => t.active && t.remainingOz >= 4);
  const isComplete = flightSelectedTapIds.length === MAX_FLIGHT_SELECTIONS;

  function findFlightVariantId(tapId: string): string | undefined {
    return items
      .flatMap((item) => item.variants)
      .find((v) => v.associatedTapId === tapId && v.pourSizeType === "FLIGHT")?.id;
  }

  async function handleAddFlight() {
    if (!selectedTabId || !isComplete) return;
    const variantIds = flightSelectedTapIds
      .map(findFlightVariantId)
      .filter((id): id is string => Boolean(id));
    if (variantIds.length !== MAX_FLIGHT_SELECTIONS) return;
    await api.addOrderItems(selectedTabId, variantIds);
    closeFlightBuilder();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Build a flight"
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
      onClick={closeFlightBuilder}
    >
      <div
        className="w-full max-w-2xl rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">Build a Flight</h2>
          <button type="button" onClick={closeFlightBuilder} aria-label="Close">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>
        <p data-testid="flight-selection-count" className="mb-4 text-sm text-[var(--pos-text-muted)]">
          {flightSelectedTapIds.length} / {MAX_FLIGHT_SELECTIONS} selected
        </p>

        <div className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
          {pourableTaps.map((tap) => {
            const selected = flightSelectedTapIds.includes(tap.id);
            const disableUnselected = !selected && flightSelectedTapIds.length >= MAX_FLIGHT_SELECTIONS;
            return (
              <button
                key={tap.id}
                type="button"
                data-testid={`flight-beer-${tap.tapNumber}`}
                aria-pressed={selected}
                disabled={disableUnselected}
                onClick={() => toggleFlightBeer(tap.id)}
                className={`rounded-[var(--pos-radius-control)] border p-3 text-left text-sm transition-colors disabled:opacity-40
                  ${
                    selected
                      ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10 text-[var(--pos-text)]"
                      : "border-[var(--pos-surface-border)] bg-[var(--pos-bg)] text-[var(--pos-text-muted)] hover:border-[var(--pos-accent)]"
                  }`}
              >
                <div className="font-semibold">{tap.beerName}</div>
                <div className="text-xs text-[var(--pos-text-muted)]">{tap.style}</div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          data-testid="add-flight-button"
          disabled={!isComplete || !selectedTabId}
          onClick={handleAddFlight}
          className="mt-4 w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-3 font-bold text-[var(--pos-accent-contrast)]
            disabled:cursor-not-allowed disabled:opacity-40"
        >
          Add Flight to Tab
        </button>
      </div>
    </div>
  );
}
