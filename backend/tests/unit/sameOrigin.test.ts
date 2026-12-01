// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { isSameOrigin } from "../../src/lib/sameOrigin.js";

describe("isSameOrigin", () => {
  it.each([
    ["no Origin (non-browser client)", undefined, "taproom.local", true],
    ["same host", "http://taproom.local", "taproom.local", true],
    ["nginx dropped the port from Host", "http://taproom.local:8080", "taproom.local", true],
    ["Vite dev proxy", "http://localhost:5173", "localhost:5173", true],
    ["IPv6 literal", "http://[::1]:5173", "[::1]:5173", true],
    ["another site", "https://evil.example", "taproom.local", false],
    ["lookalike suffix", "https://taproom.local.evil.example", "taproom.local", false],
    ["opaque origin (sandboxed iframe)", "null", "taproom.local", false],
    ["Origin but no Host", "http://taproom.local", undefined, false],
  ])("%s", (_label, origin, host, expected) => {
    expect(isSameOrigin(origin, host)).toBe(expected);
  });
});
