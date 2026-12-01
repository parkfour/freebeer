// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import {
  verifyPrivilegedAction,
  InvalidCredentialsError,
  InsufficientPrivilegeError,
} from "../../src/staff/privilegeService.js";

const prisma = new PrismaClient();

async function createStaffUser(password: string, options: { active?: boolean } = {}) {
  return prisma.staffUser.create({
    data: {
      username: `staff-${randomUUID()}`,
      passwordHash: await hashPassword(password),
      active: options.active ?? true,
    },
  });
}

async function createPrivilege(key: string) {
  return prisma.privilege.create({ data: { key: `${key}-${randomUUID()}`, description: key } });
}

async function createCategoryWithPrivileges(privilegeIds: string[]) {
  const category = await prisma.privilegeCategory.create({ data: { name: `Category ${randomUUID()}` } });
  for (const privilegeId of privilegeIds) {
    await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId } });
  }
  return category;
}

async function assignCategory(staffUserId: string, categoryId: string) {
  await prisma.staffUserCategory.create({ data: { staffUserId, categoryId } });
}

describe("privilegeService.verifyPrivilegedAction", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("succeeds when the password is correct and the staff member's category grants the privilege", async () => {
    const user = await createStaffUser("correct-password");
    const privilege = await createPrivilege("VOID_TAB");
    const category = await createCategoryWithPrivileges([privilege.id]);
    await assignCategory(user.id, category.id);

    const result = await verifyPrivilegedAction(user.username, "correct-password", privilege.key);
    expect(result.id).toBe(user.id);
  });

  it("rejects an unknown username", async () => {
    await expect(verifyPrivilegedAction("no-such-user", "whatever", "VOID_TAB")).rejects.toThrow(
      InvalidCredentialsError
    );
  });

  it("rejects an incorrect password", async () => {
    const user = await createStaffUser("correct-password");
    const privilege = await createPrivilege("VOID_TAB");
    const category = await createCategoryWithPrivileges([privilege.id]);
    await assignCategory(user.id, category.id);

    await expect(verifyPrivilegedAction(user.username, "wrong-password", privilege.key)).rejects.toThrow(
      InvalidCredentialsError
    );
  });

  it("rejects an inactive account even with the correct password", async () => {
    const user = await createStaffUser("correct-password", { active: false });
    await expect(verifyPrivilegedAction(user.username, "correct-password", "VOID_TAB")).rejects.toThrow(
      InvalidCredentialsError
    );
  });

  it("rejects correct credentials that don't hold the required privilege — a distinct error from bad credentials", async () => {
    const user = await createStaffUser("correct-password");
    const grantedPrivilege = await createPrivilege("VOID_TAB");
    const category = await createCategoryWithPrivileges([grantedPrivilege.id]);
    await assignCategory(user.id, category.id);

    const otherPrivilege = await createPrivilege("REFUND");
    await expect(verifyPrivilegedAction(user.username, "correct-password", otherPrivilege.key)).rejects.toThrow(
      InsufficientPrivilegeError
    );

    // The error carries the resolved staffUserId — what lets the caller
    // (requirePrivilege middleware) log this as a failed attempt by a
    // known user, unlike InvalidCredentialsError.
    try {
      await verifyPrivilegedAction(user.username, "correct-password", otherPrivilege.key);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(InsufficientPrivilegeError);
      expect((err as InsufficientPrivilegeError).staffUserId).toBe(user.id);
    }
  });

  it("rejects a staff member assigned to no category at all", async () => {
    const user = await createStaffUser("correct-password");
    const privilege = await createPrivilege("VOID_TAB");
    await expect(verifyPrivilegedAction(user.username, "correct-password", privilege.key)).rejects.toThrow(
      InsufficientPrivilegeError
    );
  });

  it("resolves the privilege through ANY of a staff member's several categories, not just the first", async () => {
    const user = await createStaffUser("correct-password");
    const privilegeA = await createPrivilege("VOID_TAB");
    const privilegeB = await createPrivilege("REFUND");
    const categoryA = await createCategoryWithPrivileges([privilegeA.id]);
    const categoryB = await createCategoryWithPrivileges([privilegeB.id]);
    await assignCategory(user.id, categoryA.id);
    await assignCategory(user.id, categoryB.id);

    const result = await verifyPrivilegedAction(user.username, "correct-password", privilegeB.key);
    expect(result.id).toBe(user.id);
  });
});
