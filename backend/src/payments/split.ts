// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Splits a dollar amount into `shareCount` shares that sum EXACTLY back to
 * the original amount, down to the cent — never relying on floating-point
 * division (which drifts: $10.01 / 3 = 3.3366666666666664). All math here
 * is done in integer cents; any leftover cent(s) after even division are
 * distributed one at a time to the first N shares, so no two shares ever
 * differ by more than a single cent.
 */
export function splitAmountIntoShares(totalAmount: number, shareCount: number): number[] {
  if (!Number.isInteger(shareCount) || shareCount <= 0) {
    throw new RangeError("shareCount must be a positive integer");
  }
  if (!(totalAmount > 0)) {
    throw new RangeError("totalAmount must be a positive number");
  }

  const totalCents = Math.round(totalAmount * 100);
  const baseCents = Math.floor(totalCents / shareCount);
  const remainderCents = totalCents - baseCents * shareCount;

  const shares: number[] = [];
  for (let i = 0; i < shareCount; i++) {
    const cents = baseCents + (i < remainderCents ? 1 : 0);
    shares.push(cents / 100);
  }
  return shares;
}
