// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { CircleDot } from "lucide-react";
import { useGuestStore } from "../store/useGuestStore";
import { computeTotal } from "../lib/billing";

export function GuestHeader() {
  const serverOnline = useGuestStore((s) => s.serverOnline);
  const tab = useGuestStore((s) => s.tab);
  const openCheckout = useGuestStore((s) => s.openCheckout);
  const tableNumber = useGuestStore((s) => s.tableNumber);
  const breweryName = useGuestStore((s) => s.breweryName);

  const { total } = tab ? computeTotal(tab.orderItems) : { total: 0 };

  return (
    <header className="sticky top-0 z-20 border-b border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-4 py-3">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <CircleDot size={12} className={serverOnline ? "text-[var(--pos-success)]" : "text-[var(--pos-danger)]"} />
            <span className="text-sm font-bold text-[var(--pos-text)]">{breweryName}</span>
          </div>
          {tableNumber && <span className="text-xs text-[var(--pos-text-muted)]">Table {tableNumber}</span>}
        </div>

        {tab && tab.status === "OPEN" && (
          <button
            type="button"
            onClick={openCheckout}
            data-testid="guest-open-checkout"
            className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-3 py-2 text-sm font-bold text-[var(--pos-accent-contrast)]"
          >
            Tab: ${total.toFixed(2)}
          </button>
        )}
        {tab && tab.status !== "OPEN" && (
          <span className="rounded-[var(--pos-radius)] bg-emerald-500/20 px-3 py-2 text-sm font-bold text-[var(--pos-success)]">
            Paid
          </span>
        )}
      </div>
    </header>
  );
}
