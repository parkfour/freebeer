// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Tab } from "../types";

/**
 * How long a card preauth has typically been observed to stay valid
 * before a processor may let it expire — real POS batch settlement is
 * usually daily specifically to stay well inside that window. Used to
 * flag an AWAITING_TIP tab (dual-receipt checkout) that's gone too long
 * without being settled (SettleCardTipsModal.tsx / HeaderBar.tsx),
 * since settlement itself has no enforced cadence at all.
 */
export const STALE_AWAITING_TIP_HOURS = 24;

/**
 * Hours since this tab's preauth was placed — the best available proxy
 * for "how long has this been sitting AWAITING_TIP," since the tab
 * doesn't carry its own "entered AWAITING_TIP at" timestamp. The most
 * recent AUTHORIZED transaction's createdAt is set the moment
 * dual-receipt-checkout runs (it requires an existing preauth), so it's
 * accurate to within the brief preauth-then-print gap. Falls back to
 * openedAt for the (should-be-impossible) case of no AUTHORIZED
 * transaction on an AWAITING_TIP tab.
 */
export function hoursAwaitingTip(tab: Tab, now: Date = new Date()): number {
  const authorized = (tab.paymentTransactions ?? [])
    .filter((t) => t.state === "AUTHORIZED")
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
  const since = authorized ? new Date(authorized.createdAt) : new Date(tab.openedAt);
  return (now.getTime() - since.getTime()) / (1000 * 60 * 60);
}

export function isStaleAwaitingTip(tab: Tab, now: Date = new Date()): boolean {
  return hoursAwaitingTip(tab, now) >= STALE_AWAITING_TIP_HOURS;
}

/** "45m", "3.2h", or "2.1d" — whichever unit reads most naturally at that duration. */
export function formatHoursAwaitingTip(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 24) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}
