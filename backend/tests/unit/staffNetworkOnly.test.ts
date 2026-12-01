// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { staffNetworkOnly } from "../../src/middleware/staffNetworkOnly.js";

function callMiddleware(ip: string | undefined) {
  const req = { ip } as Request;
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const res = { status } as unknown as Response;
  const next = vi.fn() as NextFunction;

  staffNetworkOnly(req, res, next);
  return { status, json, next };
}

const ORIGINAL_ENV = process.env.ADMIN_ALLOWED_CIDRS;

beforeEach(() => {
  delete process.env.ADMIN_ALLOWED_CIDRS;
});

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.ADMIN_ALLOWED_CIDRS;
  else process.env.ADMIN_ALLOWED_CIDRS = ORIGINAL_ENV;
});

describe("staffNetworkOnly (default allowlist: RFC1918 private ranges + loopback)", () => {
  it("allows loopback (IPv4 and IPv6)", () => {
    for (const ip of ["127.0.0.1", "::1"]) {
      const { next, status } = callMiddleware(ip);
      expect(next).toHaveBeenCalledOnce();
      expect(status).not.toHaveBeenCalled();
    }
  });

  it("allows every RFC1918 private range", () => {
    for (const ip of ["10.1.2.3", "172.16.0.5", "172.31.255.254", "192.168.1.42", "192.168.0.1"]) {
      const { next } = callMiddleware(ip);
      expect(next).toHaveBeenCalledOnce();
    }
  });

  it("denies a public IP with 403 and does not call next()", () => {
    const { next, status, json } = callMiddleware("8.8.8.8");
    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringMatching(/staff network/i) }));
  });

  it("denies an address just outside the 172.16.0.0/12 range (172.32.x.x)", () => {
    const { next, status } = callMiddleware("172.32.0.1");
    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(403);
  });

  it("normalizes an IPv4-mapped-IPv6 address (dual-stack socket) before matching", () => {
    const { next } = callMiddleware("::ffff:192.168.1.5");
    expect(next).toHaveBeenCalledOnce();
  });

  it("denies a missing or unparseable client IP rather than failing open", () => {
    for (const ip of [undefined, "", "not-an-ip"]) {
      const { next, status } = callMiddleware(ip);
      expect(next).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(403);
    }
  });
});

describe("staffNetworkOnly (ADMIN_ALLOWED_CIDRS override)", () => {
  it("scopes the allowlist down to exactly the configured CIDR(s), denying the default private ranges", () => {
    process.env.ADMIN_ALLOWED_CIDRS = "203.0.113.0/24";

    const allowed = callMiddleware("203.0.113.42");
    expect(allowed.next).toHaveBeenCalledOnce();

    const denied = callMiddleware("192.168.1.1"); // in the DEFAULT allowlist, but not this configured one
    expect(denied.next).not.toHaveBeenCalled();
    expect(denied.status).toHaveBeenCalledWith(403);
  });

  it("supports multiple comma-separated CIDRs", () => {
    process.env.ADMIN_ALLOWED_CIDRS = "203.0.113.0/24, 198.51.100.0/24";

    expect(callMiddleware("203.0.113.1").next).toHaveBeenCalledOnce();
    expect(callMiddleware("198.51.100.1").next).toHaveBeenCalledOnce();
    expect(callMiddleware("10.0.0.1").next).not.toHaveBeenCalled();
  });

  it("treats 0.0.0.0/0 as matching every address, IPv6 clients included", () => {
    // The demo's documented "wide open" override (.env.demo.example) —
    // found live not actually wide open: a genuinely IPv6 client (not an
    // IPv4-mapped one) was silently rejected because 0.0.0.0/0 is
    // strictly an IPv4-only CIDR, and a real visitor connecting through
    // Cloudflare over IPv6 hit exactly this.
    process.env.ADMIN_ALLOWED_CIDRS = "0.0.0.0/0";

    expect(callMiddleware("8.8.8.8").next).toHaveBeenCalledOnce();
    expect(callMiddleware("2001:4860:4860::8888").next).toHaveBeenCalledOnce();
  });
});
