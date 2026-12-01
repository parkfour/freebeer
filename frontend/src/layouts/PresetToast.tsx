// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { LeftNav } from "../components/LeftNav";
import { ActionGrid } from "../components/ActionGrid";
import { ActiveBillSidebar } from "../components/ActiveBillSidebar";

/**
 * Toast-style register layout: persistent right-hand bill sidebar,
 * central fast-tap grid, category rail on the left (the top search rail
 * lives in HeaderBar, which BartenderApp renders above every layout
 * preset — it isn't layout-specific).
 *
 * Renders the exact same LeftNav/ActionGrid/ActiveBillSidebar components
 * PresetSquare does, just arranged differently — no order/tab/category
 * logic is duplicated here, only the container structure around it.
 */
export function PresetToast() {
  return (
    <div className="flex flex-1 overflow-hidden" data-testid="preset-toast">
      <LeftNav orientation="vertical" />
      <ActionGrid />
      <ActiveBillSidebar />
    </div>
  );
}
