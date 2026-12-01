// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Request, Response } from "express";

/**
 * Every payment-mutating endpoint requires an `Idempotency-Key` header
 * (matching Stripe's own convention) — this is what lets a client safely
 * retry a request that timed out without risking a duplicate charge; see
 * PaymentTransactionService for how it's actually used.
 *
 * Returns the key, or writes a 400 response and returns null if it's
 * missing/blank — callers should `return` immediately when this returns
 * null.
 */
export function requireIdempotencyKey(req: Request, res: Response): string | null {
  const raw = req.header("Idempotency-Key");
  if (!raw || !raw.trim()) {
    res.status(400).json({ error: "An 'Idempotency-Key' header is required for this endpoint." });
    return null;
  }
  return raw.trim();
}
