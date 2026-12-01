// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { useStore } from "../store/useStore";
import { computeTotal } from "../lib/billing";
import { OpenTabPrompt } from "./OpenTabPrompt";
import type { RestaurantTable, Seat, Tab } from "../types";

/**
 * The spatial "open/find a tab" surface — a snap-to-grid floor map,
 * replacing/augmenting TableGrid.tsx's flat list. Tapping an empty
 * tile opens a new tab there (for bar seats, this is the *only* way a
 * bartender can open a walk-up tab from the UI at all — see
 * ARCHITECTURE.md's Floor Plan Map section for why that gap existed);
 * tapping an occupied tile hands the resolved tab back to the caller
 * via onTabReady, same interaction semantics TableGrid already
 * established. Only placed tables/seats (posRow/posCol both non-null)
 * are rendered — callers decide whether to fall back to a flat list
 * when nothing is placed yet.
 */
export function FloorMap({
  tables,
  seats = [],
  onTabReady,
}: {
  tables: RestaurantTable[];
  seats?: Seat[];
  onTabReady: (tab: Tab) => void;
}) {
  const tabs = useStore((s) => s.tabs);
  const addTab = useStore((s) => s.addTab);
  const [promptTarget, setPromptTarget] = useState<{ kind: "table" | "seat"; number: number } | null>(null);

  const placedTables = tables.filter((t) => t.posRow != null && t.posCol != null);
  const placedSeats = seats.filter((s) => s.posRow != null && s.posCol != null);

  const maxRow = Math.max(0, ...placedTables.map((t) => t.posRow!), ...placedSeats.map((s) => s.posRow!));
  const maxCol = Math.max(0, ...placedTables.map((t) => t.posCol!), ...placedSeats.map((s) => s.posCol!));

  function handleTap(kind: "table" | "seat", number: number, existing: Tab | undefined) {
    if (existing) {
      onTabReady(existing);
      return;
    }
    setPromptTarget({ kind, number });
  }

  if (placedTables.length === 0 && placedSeats.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center">
        <p className="text-sm font-semibold text-[var(--pos-text)]">No floor map set up yet.</p>
        <p className="text-sm text-[var(--pos-text-muted)]">
          A manager can place tables and bar seats in Manager Settings → Floor Plan.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-2 overflow-auto p-3">
      <div
        className="grid gap-2"
        style={{
          gridTemplateColumns: `repeat(${maxCol + 1}, minmax(72px, 1fr))`,
          gridTemplateRows: `repeat(${maxRow + 1}, 72px)`,
        }}
      >
        {placedTables.map((table) => {
          const openTab = tabs.find((t) => t.tableNumber === table.tableNumber && t.status === "OPEN");
          const total = openTab ? computeTotal(openTab.orderItems).total : 0;
          return (
            <button
              key={table.id}
              type="button"
              data-testid={`map-table-${table.tableNumber}`}
              onClick={() => handleTap("table", table.tableNumber, openTab)}
              style={{ gridRow: table.posRow! + 1, gridColumn: table.posCol! + 1 }}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-[var(--pos-radius)] border p-1 text-center
                shadow-[var(--pos-shadow)] active:scale-[0.96] transition-transform ${
                  openTab
                    ? "border-[var(--pos-accent)] bg-[var(--pos-surface)]"
                    : "border-[var(--pos-surface-border)] bg-[var(--pos-surface)]"
                }`}
            >
              <div className="text-sm font-[var(--pos-font-weight)] text-[var(--pos-text)]">Table {table.tableNumber}</div>
              <div className="text-xs text-[var(--pos-text-muted)]">{openTab ? `$${total.toFixed(2)}` : "Open"}</div>
            </button>
          );
        })}
        {placedSeats.map((seat) => {
          const openTab = tabs.find((t) => t.seatNumber === seat.seatNumber && t.status === "OPEN");
          const total = openTab ? computeTotal(openTab.orderItems).total : 0;
          return (
            <button
              key={seat.id}
              type="button"
              data-testid={`map-seat-${seat.seatNumber}`}
              onClick={() => handleTap("seat", seat.seatNumber, openTab)}
              style={{ gridRow: seat.posRow! + 1, gridColumn: seat.posCol! + 1 }}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-full border p-1 text-center
                shadow-[var(--pos-shadow)] active:scale-[0.96] transition-transform ${
                  openTab
                    ? "border-[var(--pos-accent)] bg-[var(--pos-surface)]"
                    : "border-[var(--pos-surface-border)] bg-[var(--pos-surface)]"
                }`}
            >
              <div className="text-sm font-[var(--pos-font-weight)] text-[var(--pos-text)]">Bar {seat.seatNumber}</div>
              <div className="text-xs text-[var(--pos-text-muted)]">{openTab ? `$${total.toFixed(2)}` : "Open"}</div>
            </button>
          );
        })}
      </div>

      {promptTarget && (
        <OpenTabPrompt
          kind={promptTarget.kind}
          number={promptTarget.number}
          defaultName={promptTarget.kind === "table" ? `Table ${promptTarget.number}` : `Bar ${promptTarget.number}`}
          onDone={(tab) => {
            addTab(tab);
            setPromptTarget(null);
            onTabReady(tab);
          }}
          onCancel={() => setPromptTarget(null)}
        />
      )}
    </div>
  );
}
