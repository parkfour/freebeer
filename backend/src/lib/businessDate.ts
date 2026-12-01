// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

// A venue's "business date" is its own calendar date, not UTC's: a sale at
// 9pm in an Eastern-time taproom belongs to that evening, not tomorrow.
// The server's local time zone IS the venue's: docker-compose.prod.yml sets
// TZ from VENUE_TIMEZONE (happy-hour pricing rules rely on the same thing).

const BUSINESS_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const pad = (n: number) => String(n).padStart(2, "0");

/** The venue-local calendar date of an instant, as YYYY-MM-DD. */
export function businessDateOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The instants spanning business dates `from` through `to` inclusive
 * (YYYY-MM-DD each): local midnight at the start of `from` to the last
 * millisecond of `to`. Null if either isn't a real calendar date.
 */
export function businessDayRange(from: string, to: string): { from: Date; to: Date } | null {
  const start = parseBusinessDate(from);
  const end = parseBusinessDate(to);
  if (!start || !end) return null;
  const endExclusive = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1);
  return { from: start, to: new Date(endExclusive.getTime() - 1) };
}

function parseBusinessDate(s: string): Date | null {
  const m = BUSINESS_DATE.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  // Rejects 2026-02-30 and the like, which Date silently rolls over.
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}
