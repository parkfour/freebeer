// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Request, Response, NextFunction } from "express";
import { isStaffNetworkIp } from "../lib/staffNetwork.js";

/**
 * Defense-in-depth for every `/api/admin/*` route (Manager Settings,
 * database backup/restore, ...). The PRIMARY control is at the network
 * edge — `frontend/nginx.conf.template`'s `allow`/`deny` block on
 * `location /api/admin/`, which refuses a non-staff-VLAN request before
 * it ever reaches this process. This middleware exists for the case that
 * control is bypassed or misconfigured (a client hitting the backend
 * directly, a reverse-proxy config error) — it must never be the only
 * thing standing between a guest device and the database.
 *
 * A confirmation phrase or secret embedded in a request body is NOT an
 * acceptable substitute for either of these: this is an open-source
 * repo, so any such phrase is public knowledge to anyone who reads the
 * source, not a real credential.
 *
 * The actual CIDR check lives in lib/staffNetwork.ts (isStaffNetworkIp)
 * — shared with the Socket.io "staff" room join (sockets/io.ts), so
 * there's exactly one definition of "staff network" for both HTTP and
 * WebSocket traffic. Defaults to RFC1918 private ranges + loopback,
 * which is safe for local dev (direct backend access, no nginx in
 * front — trust proxy isn't engaged, so req.ip is just the loopback
 * socket address) and matches every real taproom's actual Staff VLAN.
 * Override with ADMIN_ALLOWED_CIDRS (comma-separated) to scope it down
 * to the real subnet in production — see docker-compose.prod.yml /
 * nginx.conf.template, which should be kept in sync with the same value.
 */
export function staffNetworkOnly(req: Request, res: Response, next: NextFunction): void {
  if (!isStaffNetworkIp(req.ip)) {
    res.status(403).json({ error: "This endpoint is only reachable from the staff network." });
    return;
  }
  next();
}
