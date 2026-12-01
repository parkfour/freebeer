// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * True for a genuine connectivity failure (fetch never got a response at
 * all — offline, DNS failure, connection refused) as opposed to the
 * server actually responding with a rejection (an unknown variant, a
 * closed tab, ...). `frontend/src/lib/api.ts`'s `request()` lets a raw
 * fetch() failure propagate as-is — browsers throw a TypeError for that
 * ("Failed to fetch" in Chrome, "NetworkError when attempting to fetch
 * resource" in Firefox) — while an HTTP error response is caught there
 * and re-thrown as a plain Error with the server's own message. That
 * distinction is exactly what decides whether an action belongs in the
 * offline queue (network failure: queue it, retry later) or should be
 * surfaced to the guest immediately (a real rejection: retrying it
 * unchanged would never succeed).
 */
export function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError;
}
