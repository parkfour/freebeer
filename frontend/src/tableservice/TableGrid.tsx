// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { computeTotal } from "../lib/billing";

/**
 * The table picker — full-width, single-column cards (same mobile
 * pattern as GuestTablePage's cards, not the bartender rail's grid).
 * Tapping an empty table opens a tab against it immediately (no
 * name-entry step — "Table N" is name enough, matching how fast a
 * server needs to move); tapping an occupied one just navigates to it.
 */
export function TableGrid({ onSelectTable }: { onSelectTable: (tableNumber: number) => void }) {
  const tables = useStore((s) => s.tables);
  const tabs = useStore((s) => s.tabs);
  const addTab = useStore((s) => s.addTab);
  const [opening, setOpening] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleOpenTable(tableNumber: number) {
    setOpening(tableNumber);
    setError(null);
    try {
      const tab = await api.createTab(`Table ${tableNumber}`, undefined, tableNumber);
      addTab(tab);
      onSelectTable(tableNumber);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open that table.");
    } finally {
      setOpening(null);
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
      {error && (
        <p role="alert" className="text-sm text-[var(--pos-danger)]">
          {error}
        </p>
      )}
      {tables.length === 0 && (
        <p className="p-4 text-center text-sm text-[var(--pos-text-muted)]">No tables configured yet.</p>
      )}
      {tables.map((table) => {
        const openTab = tabs.find((t) => t.tableNumber === table.tableNumber && t.status === "OPEN");
        const total = openTab ? computeTotal(openTab.orderItems).total : 0;
        return (
          <button
            key={table.id}
            type="button"
            data-testid={`table-card-${table.tableNumber}`}
            disabled={opening !== null}
            onClick={() => (openTab ? onSelectTable(table.tableNumber) : handleOpenTable(table.tableNumber))}
            className={`flex w-full items-center justify-between rounded-[var(--pos-radius)] border p-4 text-left
              shadow-[var(--pos-shadow)] active:scale-[0.98] transition-transform disabled:opacity-40 ${
                openTab
                  ? "border-[var(--pos-accent)] bg-[var(--pos-surface)]"
                  : "border-[var(--pos-surface-border)] bg-[var(--pos-surface)]"
              }`}
          >
            <div>
              <div className="text-lg font-[var(--pos-font-weight)] text-[var(--pos-text)]">Table {table.tableNumber}</div>
              <div className="text-sm text-[var(--pos-text-muted)]">
                {openTab ? (opening === table.tableNumber ? "Opening..." : "Occupied") : opening === table.tableNumber ? "Opening..." : "Open"}
              </div>
            </div>
            {openTab && <div className="text-lg font-bold text-[var(--pos-text)]">${total.toFixed(2)}</div>}
          </button>
        );
      })}
    </div>
  );
}
