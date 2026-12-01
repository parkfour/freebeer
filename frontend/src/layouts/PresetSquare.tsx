// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { LeftNav } from "../components/LeftNav";
import { ActionGrid } from "../components/ActionGrid";
import { ActiveBillSidebar } from "../components/ActiveBillSidebar";

/**
 * Square-style register layout: a prominent top category tab bar
 * (LeftNav rendered horizontally — same component, same useStore hooks
 * as PresetToast's vertical rail, just a different orientation prop) and
 * a collapsible order drawer instead of a permanently-docked sidebar.
 * The drawer's open/closed state is purely presentational (this
 * component's own local state) — it never touches ActiveBillSidebar's
 * internals, which render identically to PresetToast's.
 */
export function PresetSquare() {
  const [drawerOpen, setDrawerOpen] = useState(true);

  return (
    <div className="flex flex-1 flex-col overflow-hidden" data-testid="preset-square">
      <LeftNav orientation="horizontal" />

      <div className="flex items-center justify-end border-b border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-1.5">
        <button
          type="button"
          data-testid="toggle-bill-drawer"
          onClick={() => setDrawerOpen((open) => !open)}
          className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pos-text-muted)] hover:text-[var(--pos-text)]"
        >
          {drawerOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
          {drawerOpen ? "Hide bill" : "Show bill"}
        </button>
      </div>

      <div className="flex flex-1 overflow-hidden">
        <ActionGrid />
        <div
          data-testid="bill-drawer"
          data-open={drawerOpen}
          className={`flex-shrink-0 overflow-hidden transition-[width] duration-200 ${drawerOpen ? "w-80" : "w-0"}`}
        >
          <ActiveBillSidebar />
        </div>
      </div>
    </div>
  );
}
