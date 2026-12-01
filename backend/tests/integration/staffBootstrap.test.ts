// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { startStaffSubsystem } from "../../src/staff/index.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";
import { verifyPrivilegedAction } from "../../src/staff/privilegeService.js";

const prisma = new PrismaClient();

const ORIGINAL_OWNER_USERNAME = process.env.OWNER_USERNAME;
const ORIGINAL_OWNER_PASSWORD = process.env.OWNER_PASSWORD;

async function clearAllStaffData() {
  // StaffUserCategory cascades from StaffUser; PrivilegeCategoryPrivilege
  // cascades from either side. Privilege/PrivilegeCategory themselves are
  // NOT cleared — syncPrivilegeRegistry() is idempotent (upsert) and other
  // tests may depend on the canonical privileges existing.
  await prisma.privilegedActionLog.deleteMany();
  await prisma.staffUserCategory.deleteMany();
  await prisma.staffUser.deleteMany();
}

beforeEach(async () => {
  await clearAllStaffData();
  delete process.env.OWNER_USERNAME;
  delete process.env.OWNER_PASSWORD;
});

afterEach(async () => {
  await clearAllStaffData();
  if (ORIGINAL_OWNER_USERNAME === undefined) delete process.env.OWNER_USERNAME;
  else process.env.OWNER_USERNAME = ORIGINAL_OWNER_USERNAME;
  if (ORIGINAL_OWNER_PASSWORD === undefined) delete process.env.OWNER_PASSWORD;
  else process.env.OWNER_PASSWORD = ORIGINAL_OWNER_PASSWORD;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("startStaffSubsystem: privilege registry sync", () => {
  it("ensures every canonical privilege key exists as a row, regardless of bootstrap state", async () => {
    await startStaffSubsystem();

    // Subset match, not exact-equal: this table is shared with other test
    // files (e.g. privilegeService.test.ts creates its own randomly-keyed
    // Privilege rows, which don't collide on uniqueness but do coexist).
    const keys = (await prisma.privilege.findMany()).map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(Object.values(PRIVILEGE_KEYS)));
  });
});

describe("startStaffSubsystem: owner bootstrap", () => {
  it("creates an owner account with every privilege when none exist and OWNER_USERNAME/OWNER_PASSWORD are set", async () => {
    process.env.OWNER_USERNAME = `owner-${Date.now()}`;
    process.env.OWNER_PASSWORD = "correct-owner-password";

    await startStaffSubsystem();

    const owner = await prisma.staffUser.findUniqueOrThrow({ where: { username: process.env.OWNER_USERNAME } });
    expect(owner.active).toBe(true);

    // The owner can successfully authenticate for EVERY privilege.
    for (const key of Object.values(PRIVILEGE_KEYS)) {
      const result = await verifyPrivilegedAction(process.env.OWNER_USERNAME!, "correct-owner-password", key);
      expect(result.id).toBe(owner.id);
    }
  });

  it("does not create a second owner (or throw) if a StaffUser already exists — bootstrap is a one-time, not every-restart, action", async () => {
    process.env.OWNER_USERNAME = `owner-${Date.now()}`;
    process.env.OWNER_PASSWORD = "correct-owner-password";
    await startStaffSubsystem();
    const countAfterFirst = await prisma.staffUser.count();

    // A second boot, even with the SAME env vars still set, must not create a duplicate.
    await startStaffSubsystem();
    expect(await prisma.staffUser.count()).toBe(countAfterFirst);
  });

  it("does nothing (no throw, no StaffUser created) when no accounts exist and OWNER_USERNAME/OWNER_PASSWORD are unset", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(startStaffSubsystem()).resolves.not.toThrow();

    expect(await prisma.staffUser.count()).toBe(0);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/no privileged action/i));
  });
});
