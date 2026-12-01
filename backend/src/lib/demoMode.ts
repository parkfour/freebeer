// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { RequestHandler } from "express";

/**
 * The public demo (docker-compose.demo*.yml sets DEMO_MODE=true) publishes
 * its owner login on the page, so anyone can sign in as the owner. A few
 * things must stay out of their reach there: connecting a real card
 * processor (a visitor's live Stripe keys would charge other visitors'
 * real cards) and changing the published owner account (everyone else
 * would be locked out until the nightly reset).
 */
export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === "true";
}

/** Refuses the request on the public demo, with `reason` shown to the visitor. */
export function notOnDemo(reason: string): RequestHandler {
  return (_req, res, next) => {
    if (isDemoMode()) return res.status(403).json({ error: `This is the public demo: ${reason}` });
    next();
  };
}
