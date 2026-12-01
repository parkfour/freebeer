// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Request, Response, NextFunction } from "express";

/**
 * Staff are trusted by network address, not by login, so a web page from
 * anywhere else, loaded on a staff tablet, would otherwise act with that
 * tablet's trust. Browsers stamp every cross-site write and WebSocket
 * handshake with an Origin header; the app itself is always served from
 * the same host as the API (nginx in production, Vite's proxy in dev).
 * A missing Origin is a non-browser client (curl, tests, hardware), which
 * has no ambient trust to borrow.
 */
export function isSameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  if (!host) return false;
  try {
    // Hostname only: nginx forwards Host without the port ($host), so an
    // install on a non-default FRONTEND_HTTP_PORT would otherwise never match.
    return new URL(origin).hostname === new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function sameOriginWrites(req: Request, res: Response, next: NextFunction): void {
  if (!SAFE_METHODS.has(req.method) && !isSameOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: "Cross-origin requests are not allowed." });
    return;
  }
  next();
}
