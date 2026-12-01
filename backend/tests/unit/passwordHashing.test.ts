// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword, UnsupportedPasswordHashError } from "../../src/staff/passwordHashing.js";

describe("passwordHashing", () => {
  it("verifies the correct password against its own hash", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
  });

  it("rejects an incorrect password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await verifyPassword("wrong password", hash)).toBe(false);
  });

  it("is case-sensitive and exact", async () => {
    const hash = await hashPassword("Password1");
    expect(await verifyPassword("password1", hash)).toBe(false);
    expect(await verifyPassword("Password1 ", hash)).toBe(false);
  });

  it("produces a different hash each time (random salt), even for the identical password", async () => {
    const a = await hashPassword("same password");
    const b = await hashPassword("same password");
    expect(a).not.toBe(b);
    expect(await verifyPassword("same password", a)).toBe(true);
    expect(await verifyPassword("same password", b)).toBe(true);
  });

  it("stores a self-describing scrypt$salt$hash string", async () => {
    const hash = await hashPassword("x");
    const parts = hash.split("$");
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe("scrypt");
    expect(parts[1]).toMatch(/^[0-9a-f]+$/);
    expect(parts[2]).toMatch(/^[0-9a-f]+$/);
  });

  it("throws UnsupportedPasswordHashError for a stored value not in the expected format", async () => {
    await expect(verifyPassword("anything", "not-a-real-hash")).rejects.toThrow(UnsupportedPasswordHashError);
    await expect(verifyPassword("anything", "bcrypt$abc$def")).rejects.toThrow(UnsupportedPasswordHashError);
  });

  it("handles empty and very long passwords without throwing", async () => {
    const emptyHash = await hashPassword("");
    expect(await verifyPassword("", emptyHash)).toBe(true);

    const longPassword = "x".repeat(5000);
    const longHash = await hashPassword(longPassword);
    expect(await verifyPassword(longPassword, longHash)).toBe(true);
  });
});
