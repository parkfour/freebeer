// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { FloorMap } from "./FloorMap";
import { computeTotal } from "../lib/billing";

/**
 * When the venue runs "just tabs" (floorPlanEnabled off) this is a plain
 * list of open tabs instead of the map — new ones come from HeaderBar's
 * New Tab button.
 *
 * Bartender rail's floor map overlay — the staff-facing open/find
 * surface, reached from a HeaderBar icon (same pattern as Tap Setup/
 * Pricing Rules). Tapping a tile resolves a tab and both selects it
 * (so ActiveBillSidebar shows it) and closes the overlay. Distinct
 * from FloorPlanSetupModal, which is the owner-facing editor.
 */
export function FloorMapModal() {
  const isOpen = useStore((s) => s.floorMapOpen);
  const close = useStore((s) => s.closeFloorMap);
  const tables = useStore((s) => s.tables);
  const seats = useStore((s) => s.seats);
  const selectTab = useStore((s) => s.selectTab);
  const tabs = useStore((s) => s.tabs);
  const floorPlanEnabled = useStore((s) => s.featureFlags?.floorPlanEnabled ?? true);

  if (!isOpen) return null;
  const openTabs = tabs.filter((t) => t.status === "OPEN");

  return (
    <div role="dialog" aria-modal="true" aria-label="Floor Map" className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4" onClick={close}>
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">{floorPlanEnabled ? "Floor Map" : "Open Tabs"}</h2>
          <button type="button" onClick={close} aria-label="Close">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>
        {floorPlanEnabled ? (
          <FloorMap
            tables={tables}
            seats={seats}
            onTabReady={(tab) => {
              selectTab(tab.id);
              close();
            }}
          />
        ) : openTabs.length === 0 ? (
          <p className="p-6 text-center text-sm text-[var(--pos-text-muted)]">No open tabs. Start one with New Tab.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-2 overflow-auto p-1 sm:grid-cols-3">
            {openTabs.map((tab) => (
              <li key={tab.id}>
                <button
                  type="button"
                  data-testid={`open-tabs-list-${tab.id}`}
                  onClick={() => {
                    selectTab(tab.id);
                    close();
                  }}
                  className="flex w-full flex-col items-start rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3 text-left
                    hover:border-[var(--pos-accent)]"
                >
                  <span className="text-sm font-semibold text-[var(--pos-text)]">{tab.tabName}</span>
                  <span className="text-xs text-[var(--pos-text-muted)]">${computeTotal(tab.orderItems).total.toFixed(2)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
