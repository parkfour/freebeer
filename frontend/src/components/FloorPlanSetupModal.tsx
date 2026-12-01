// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import type { RestaurantTable, Seat } from "../types";

// A fixed-size grid, not an infinitely expandable canvas — matches the
// agreed snap-to-grid scope (simple layout tool, not a pixel-perfect
// floor-plan editor). Comfortably covers a modest taproom; revisit if a
// real venue ever needs more.
const GRID_ROWS = 6;
const GRID_COLS = 8;

type Selection = { kind: "table" | "seat"; id: string; number: number } | null;

/**
 * Owner-facing floor map editor, opened from Manager Settings. Tap an
 * empty cell in "place" mode to add a table/seat there; tap a placed
 * tile to select it, then Move (tap a new empty cell) or Remove it.
 * Mirrors TapSetupModal's list/step-up conventions but as a single grid
 * view rather than a list->form flow — there's no separate "form" here,
 * just placement.
 */
export function FloorPlanSetupModal() {
  const isOpen = useStore((s) => s.floorPlanSetupOpen);
  const close = useStore((s) => s.closeFloorPlanSetup);
  const tables = useStore((s) => s.tables);
  const seats = useStore((s) => s.seats);
  const setTables = useStore((s) => s.setTables);
  const setSeats = useStore((s) => s.setSeats);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [placing, setPlacing] = useState<"table" | "seat" | null>(null);
  const [moving, setMoving] = useState<Selection>(null);
  const [selected, setSelected] = useState<Selection>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!isOpen) return null;

  async function refresh() {
    const [freshTables, freshSeats] = await Promise.all([api.getTables(), api.getSeats()]);
    setTables(freshTables);
    setSeats(freshSeats);
  }

  function cellFor(row: number, col: number): { kind: "table" | "seat"; entity: RestaurantTable | Seat } | null {
    const table = tables.find((t) => t.posRow === row && t.posCol === col);
    if (table) return { kind: "table", entity: table };
    const seat = seats.find((s) => s.posRow === row && s.posCol === col);
    if (seat) return { kind: "seat", entity: seat };
    return null;
  }

  async function handleEmptyCellTap(row: number, col: number) {
    setError(null);
    if (moving) {
      setBusy(true);
      try {
        await requestAction(`Move ${moving.kind}`, async (creds) => {
          if (moving.kind === "table") await api.setTablePosition(moving.id, { posRow: row, posCol: col }, creds);
          else await api.setSeatPosition(moving.id, { posRow: row, posCol: col }, creds);
          await refresh();
        });
        setMoving(null);
        setSelected(null);
      } catch (err) {
        if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!placing) return;
    setBusy(true);
    try {
      await requestAction(`Place ${placing}`, async (creds) => {
        if (placing === "table") {
          const nextNumber = tables.reduce((max, t) => Math.max(max, t.tableNumber), 0) + 1;
          await api.createFloorPlanTable(nextNumber, { posRow: row, posCol: col }, creds);
        } else {
          const nextNumber = seats.reduce((max, s) => Math.max(max, s.seatNumber), 0) + 1;
          await api.createSeat(nextNumber, { posRow: row, posCol: col }, creds);
        }
        await refresh();
      });
      setPlacing(null);
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function handleTileTap(kind: "table" | "seat", entity: RestaurantTable | Seat) {
    if (placing || moving) return;
    const number = kind === "table" ? (entity as RestaurantTable).tableNumber : (entity as Seat).seatNumber;
    setSelected({ kind, id: entity.id, number });
  }

  async function handleRemove() {
    if (!selected) return;
    setError(null);
    setBusy(true);
    try {
      await requestAction(`Remove ${selected.kind}`, async (creds) => {
        if (selected.kind === "table") await api.setTablePosition(selected.id, { posRow: null, posCol: null }, creds);
        else await api.deleteSeat(selected.id, creds);
        await refresh();
      });
      setSelected(null);
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const cells = Array.from({ length: GRID_ROWS }, (_, row) => Array.from({ length: GRID_COLS }, (_, col) => cellFor(row, col)));

  return (
    <>
      {privilegedActionModal}
      <div role="dialog" aria-modal="true" aria-label="Floor Plan Setup" className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4" onClick={close}>
        <div
          className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--pos-text)]">Floor Plan Setup</h2>
            <button type="button" onClick={close} aria-label="Close">
              <X size={20} className="text-[var(--pos-text-muted)]" />
            </button>
          </div>

          {error && (
            <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
              {error}
            </p>
          )}

          <p className="mb-3 text-sm text-[var(--pos-text-muted)]">
            {moving
              ? `Tap an empty cell to move ${moving.kind} ${moving.number}.`
              : placing
                ? `Tap an empty cell to place the next ${placing}.`
                : "Tap Place Table / Place Seat, then tap a cell. Tap a placed tile to move or remove it."}
          </p>

          <div className="mb-4 flex gap-2">
            <button
              type="button"
              data-testid="floor-plan-place-table"
              aria-pressed={placing === "table"}
              disabled={busy}
              onClick={() => {
                setSelected(null);
                setMoving(null);
                setPlacing((p) => (p === "table" ? null : "table"));
              }}
              className={`rounded-[var(--pos-radius-control)] border px-4 py-2 text-sm font-semibold disabled:opacity-40 ${
                placing === "table" ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              Place Table
            </button>
            <button
              type="button"
              data-testid="floor-plan-place-seat"
              aria-pressed={placing === "seat"}
              disabled={busy}
              onClick={() => {
                setSelected(null);
                setMoving(null);
                setPlacing((p) => (p === "seat" ? null : "seat"));
              }}
              className={`rounded-[var(--pos-radius-control)] border px-4 py-2 text-sm font-semibold disabled:opacity-40 ${
                placing === "seat" ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              Place Seat
            </button>
            {(placing || moving) && (
              <button
                type="button"
                onClick={() => {
                  setPlacing(null);
                  setMoving(null);
                }}
                className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-4 py-2 text-sm font-semibold text-[var(--pos-text-muted)]"
              >
                Cancel
              </button>
            )}
          </div>

          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${GRID_COLS}, minmax(0, 1fr))` }}>
            {cells.map((rowCells, row) =>
              rowCells.map((cell, col) => {
                if (!cell) {
                  return (
                    <button
                      key={`${row}-${col}`}
                      type="button"
                      data-testid={`floor-plan-cell-${row}-${col}`}
                      disabled={busy || (!placing && !moving)}
                      onClick={() => handleEmptyCellTap(row, col)}
                      className="aspect-square rounded-[var(--pos-radius)] border border-dashed border-[var(--pos-surface-border)] disabled:opacity-40"
                    />
                  );
                }
                const number = cell.kind === "table" ? (cell.entity as RestaurantTable).tableNumber : (cell.entity as Seat).seatNumber;
                const isSelected = selected?.id === cell.entity.id;
                return (
                  <button
                    key={`${row}-${col}`}
                    type="button"
                    data-testid={`floor-plan-tile-${cell.kind}-${number}`}
                    disabled={busy}
                    onClick={() => handleTileTap(cell.kind, cell.entity)}
                    className={`aspect-square rounded-[var(--pos-radius)] border p-1 text-xs font-semibold disabled:opacity-40 ${
                      cell.kind === "seat" ? "rounded-full" : ""
                    } ${isSelected ? "border-[var(--pos-accent)] bg-[var(--pos-accent)] text-[var(--pos-accent-contrast)]" : "border-[var(--pos-surface-border)] bg-[var(--pos-bg)] text-[var(--pos-text)]"}`}
                  >
                    {cell.kind === "table" ? `T${number}` : `B${number}`}
                  </button>
                );
              })
            )}
          </div>

          {selected && (
            <div className="mt-4 flex items-center justify-between rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3">
              <span className="text-sm font-semibold text-[var(--pos-text)]">
                {selected.kind === "table" ? "Table" : "Bar seat"} {selected.number}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  data-testid="floor-plan-move"
                  disabled={busy}
                  onClick={() => {
                    setMoving(selected);
                    setSelected(null);
                  }}
                  className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5 text-xs font-semibold text-[var(--pos-text)] disabled:opacity-40"
                >
                  Move
                </button>
                <button
                  type="button"
                  data-testid="floor-plan-remove"
                  disabled={busy}
                  onClick={handleRemove}
                  className="rounded-[var(--pos-radius-control)] border border-red-400 px-3 py-1.5 text-xs font-semibold text-[var(--pos-danger)] disabled:opacity-40"
                >
                  Remove
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
