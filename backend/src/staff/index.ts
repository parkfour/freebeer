// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { prisma } from "../lib/prisma.js";
import { hashPassword } from "./passwordHashing.js";
import { PRIVILEGE_KEYS, PRIVILEGE_DESCRIPTIONS } from "./privileges.js";

export {
  verifyPrivilegedAction,
  logPrivilegedAction,
  InvalidCredentialsError,
  InsufficientPrivilegeError,
} from "./privilegeService.js";
export { PRIVILEGE_KEYS, PRIVILEGE_DESCRIPTIONS, type PrivilegeKey } from "./privileges.js";
export { hashPassword, verifyPassword } from "./passwordHashing.js";

/**
 * Ensures every privilege this codebase's requirePrivilege() calls reference actually exists as a row. Idempotent — safe to run on every startup, not just once, so a newly-added privilege key shows up ready to assign the next time the backend deploys.
 * A privilege added by an upgrade is also granted to the "Owner" category (the bootstrap's all-privileges role), so the owner of an existing install isn't locked out of a new feature.
 */
async function syncPrivilegeRegistry(): Promise<void> {
  const owner = await prisma.privilegeCategory.findUnique({ where: { name: "Owner" } });
  for (const key of Object.values(PRIVILEGE_KEYS)) {
    const existed = await prisma.privilege.findUnique({ where: { key } });
    const privilege = await prisma.privilege.upsert({
      where: { key },
      update: { description: PRIVILEGE_DESCRIPTIONS[key] },
      create: { key, description: PRIVILEGE_DESCRIPTIONS[key] },
    });
    if (!existed && owner) {
      await prisma.privilegeCategoryPrivilege.upsert({
        where: { categoryId_privilegeId: { categoryId: owner.id, privilegeId: privilege.id } },
        update: {},
        create: { categoryId: owner.id, privilegeId: privilege.id },
      });
    }
  }
}

/**
 * Creates the first ("Owner") privileged account from
 * OWNER_USERNAME/OWNER_PASSWORD if no StaffUser exists yet — administering
 * privileges is itself privileged (see project design notes), so
 * something has to create the very first account able to do that. A
 * no-op once any StaffUser exists, by design: this is a one-time
 * bootstrap, not something that runs on every restart.
 */
async function bootstrapOwnerAccount(): Promise<void> {
  const existingCount = await prisma.staffUser.count();
  if (existingCount > 0) return;

  const username = process.env.OWNER_USERNAME;
  const password = process.env.OWNER_PASSWORD;
  if (!username || !password) {
    console.warn(
      "[staff] No StaffUser accounts exist and OWNER_USERNAME/OWNER_PASSWORD are not set — " +
        "no privileged action (void, refund, admin settings, restore) will be possible until an owner account exists."
    );
    return;
  }

  const passwordHash = await hashPassword(password);
  const allPrivileges = await prisma.privilege.findMany();

  await prisma.$transaction(async (tx) => {
    const owner = await tx.staffUser.create({ data: { username, passwordHash } });
    const ownerCategory = await tx.privilegeCategory.upsert({
      where: { name: "Owner" },
      update: {},
      create: { name: "Owner" },
    });
    for (const privilege of allPrivileges) {
      await tx.privilegeCategoryPrivilege.upsert({
        where: { categoryId_privilegeId: { categoryId: ownerCategory.id, privilegeId: privilege.id } },
        update: {},
        create: { categoryId: ownerCategory.id, privilegeId: privilege.id },
      });
    }
    await tx.staffUserCategory.create({ data: { staffUserId: owner.id, categoryId: ownerCategory.id } });
  });

  console.log(`[staff] Bootstrapped owner account "${username}" with every privilege.`);
}

/**
 * Boots the staff-privilege subsystem: syncs the privilege registry,
 * then bootstraps an owner account if none exists yet. Supplementary —
 * same "never block core startup" pattern as mqtt/backup (see
 * mqtt/index.ts, backup/index.ts) — a problem here means no privileged
 * action works yet, not that the whole POS is down; routine sales are
 * completely unaffected either way.
 */
export async function startStaffSubsystem(): Promise<void> {
  await syncPrivilegeRegistry();
  await bootstrapOwnerAccount();
}
