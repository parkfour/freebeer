// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import ipaddr from "ipaddr.js";

/**
 * The "is this IP on the staff network" check, factored out of
 * staffNetworkOnly.ts (the Express middleware for /api/admin/*) so the
 * same logic can gate the Socket.io "staff" room join too — one source
 * of truth for what counts as staff, not two CIDR parsers that could
 * silently drift apart. See staffNetworkOnly.ts for the full rationale
 * (defense-in-depth, defaults, ADMIN_ALLOWED_CIDRS override).
 */
const DEFAULT_ALLOWED_CIDRS = ["127.0.0.1/32", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];

function parseAllowedCidrs(raw: string | undefined): [ipaddr.IPv4 | ipaddr.IPv6, number][] {
  const list = raw
    ? raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_ALLOWED_CIDRS;
  return list.map((cidr) => ipaddr.parseCIDR(cidr));
}

/** True if `clientIp` falls within ADMIN_ALLOWED_CIDRS (or the default private-range list if unset). */
export function isStaffNetworkIp(clientIp: string | undefined): boolean {
  if (!clientIp || !ipaddr.isValid(clientIp)) return false;
  const allowedCidrs = parseAllowedCidrs(process.env.ADMIN_ALLOWED_CIDRS);
  // Normalizes an IPv4-mapped-IPv6 address (e.g. "::ffff:192.168.1.5",
  // which is what a dual-stack Node server sees for an IPv4 client) back
  // to plain IPv4 — without this, a real IPv4 client would never match
  // an IPv4 CIDR entry at all.
  const addr = ipaddr.process(clientIp);
  return allowedCidrs.some(([cidrAddr, bits]) => {
    // A /0 CIDR (0.0.0.0/0 or ::/0) is this app's documented shorthand
    // for "no restriction at all" (see .env.demo.example's STAFF_VLAN_CIDR
    // comment) — match every address regardless of family, rather than
    // the strict CIDR-spec reading where 0.0.0.0/0 is IPv4-only and
    // silently excludes any IPv6 client. Found live: a demo visitor
    // connecting over IPv6 (the default path through Cloudflare) could
    // never join the Socket.io "staff" room at all.
    if (bits === 0) return true;
    if (addr.kind() !== cidrAddr.kind()) return false;
    return (addr as ipaddr.IPv4).match([cidrAddr as ipaddr.IPv4, bits]);
  });
}
