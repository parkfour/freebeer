// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { hashPassword } from "../staff/passwordHashing.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/privileges.js";
import { isDemoMode } from "../lib/demoMode.js";

/**
 * Administers who can do what — creating/listing staff accounts, defining
 * privilege categories, and assigning categories to staff. This is itself
 * the most sensitive surface in the system (see project design notes: a
 * staff member who could grant themselves privileges would defeat the
 * whole point), so every route here is gated behind MANAGE_PRIVILEGES, on
 * top of staffNetworkOnly applied at the /api/admin mount in app.ts.
 */
export const adminPrivilegesRouter = Router();

// Applied per-route (not via router.use()) deliberately: a path-less
// router.use() runs unconditionally for *every* request that reaches this
// router, even one bound for a route that doesn't exist here at all — so
// it would silently intercept and gate requests meant for any other
// router mounted afterward at the same /api/admin prefix (e.g.
// adminTables.ts's /tables routes), rejecting them with a
// MANAGE_PRIVILEGES error that has nothing to do with what they actually
// require. This is exactly the pattern every other admin route file
// already uses.
const gate = requirePrivilege(PRIVILEGE_KEYS.MANAGE_PRIVILEGES, { action: "manage_privileges" });

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

function isRecordNotFoundError(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025";
}

function serializeStaffUser(user: { id: string; username: string; active: boolean; createdAt: Date }) {
  return { id: user.id, username: user.username, active: user.active, createdAt: user.createdAt };
}

const MIN_PASSWORD_LENGTH = 8;

function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || !password) return "password is required.";
  if (password.length < MIN_PASSWORD_LENGTH) return `The password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
  return null;
}

const DEMO_OWNER_MESSAGE = "This is the public demo: its owner account and Owner role can't be changed, so the login shown on the page keeps working for everyone.";

/** On the public demo, the published owner login (OWNER_USERNAME) and its Owner role are off limits. */
async function touchesDemoOwner(target: { staffUserId?: string; categoryId?: string }): Promise<boolean> {
  if (!isDemoMode()) return false;
  if (target.staffUserId) {
    const user = await prisma.staffUser.findUnique({ where: { id: target.staffUserId } });
    if (user && user.username === process.env.OWNER_USERNAME) return true;
  }
  if (target.categoryId) {
    const category = await prisma.privilegeCategory.findUnique({ where: { id: target.categoryId } });
    if (category?.name === "Owner") return true;
  }
  return false;
}

/** Thrown inside a transaction to undo a change that would leave nobody able to manage staff. */
class WouldLockOutError extends Error {
  constructor() {
    super("That would leave nobody able to manage staff. Give another active account a role with \"Manage staff\" (MANAGE_PRIVILEGES) first.");
  }
}

/** Runs a change, undoing it if afterwards no active account can manage privileges (nobody could ever fix it from the app again). */
async function withoutLockout<T>(change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const result = await change(tx);
    const managers = await tx.staffUser.count({
      where: {
        active: true,
        categories: { some: { category: { privileges: { some: { privilege: { key: PRIVILEGE_KEYS.MANAGE_PRIVILEGES } } } } } },
      },
    });
    if (managers === 0) throw new WouldLockOutError();
    return result;
  });
}

/**
 * Everything the Staff screen shows, in one privileged call: accounts with
 * their roles (categories), roles with their privileges, and every
 * privilege. POST so the browser can send the step-up credentials (a GET
 * can't carry a body from fetch).
 */
adminPrivilegesRouter.post("/staff-overview", gate, async (_req, res) => {
  const [staffUsers, categories, privileges] = await Promise.all([
    prisma.staffUser.findMany({ orderBy: { username: "asc" }, include: { categories: { include: { category: true } } } }),
    prisma.privilegeCategory.findMany({ orderBy: { name: "asc" }, include: { privileges: { include: { privilege: true } } } }),
    prisma.privilege.findMany({ orderBy: { key: "asc" } }),
  ]);
  res.json({
    staffUsers: staffUsers.map((user) => ({
      ...serializeStaffUser(user),
      categories: user.categories.map((c) => ({ id: c.category.id, name: c.category.name })),
    })),
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      privileges: category.privileges.map((p) => ({ id: p.privilege.id, key: p.privilege.key, description: p.privilege.description })),
    })),
    privileges,
  });
});

/** Deactivate/reactivate an account (a deactivated one can't sign in), or set a new password. */
adminPrivilegesRouter.patch<{ id: string }>("/staff-users/:id", gate, async (req, res) => {
  const { active, password } = req.body as { active?: unknown; password?: unknown };
  if (active !== undefined && typeof active !== "boolean") return res.status(400).json({ error: "active must be true or false." });
  if (password !== undefined && passwordProblem(password)) return res.status(400).json({ error: passwordProblem(password) });
  if (await touchesDemoOwner({ staffUserId: req.params.id })) return res.status(403).json({ error: DEMO_OWNER_MESSAGE });

  const data: { active?: boolean; passwordHash?: string } = {};
  if (active !== undefined) data.active = active;
  if (typeof password === "string") data.passwordHash = await hashPassword(password);
  try {
    const user = await withoutLockout((tx) => tx.staffUser.update({ where: { id: req.params.id }, data }));
    res.json(serializeStaffUser(user));
  } catch (err) {
    if (err instanceof WouldLockOutError) return res.status(409).json({ error: err.message });
    if (isRecordNotFoundError(err)) return res.status(404).json({ error: "Unknown staff user." });
    throw err;
  }
});

/** The fixed set of privileges real gated code paths correspond to — not user-creatable. */
adminPrivilegesRouter.get("/privileges", gate, async (_req, res) => {
  const privileges = await prisma.privilege.findMany({ orderBy: { key: "asc" } });
  res.json(privileges);
});

adminPrivilegesRouter.get("/staff-users", gate, async (_req, res) => {
  const staffUsers = await prisma.staffUser.findMany({
    orderBy: { username: "asc" },
    include: { categories: { include: { category: true } } },
  });
  res.json(
    staffUsers.map((user) => ({
      ...serializeStaffUser(user),
      categories: user.categories.map((c) => ({ id: c.category.id, name: c.category.name })),
    }))
  );
});

adminPrivilegesRouter.post("/staff-users", gate, async (req, res) => {
  const { username, password } = req.body as { username?: unknown; password?: unknown };
  if (typeof username !== "string" || !username) {
    return res.status(400).json({ error: "username is required." });
  }
  if (passwordProblem(password)) {
    return res.status(400).json({ error: passwordProblem(password) });
  }

  try {
    const passwordHash = await hashPassword(password as string);
    const staffUser = await prisma.staffUser.create({ data: { username, passwordHash } });
    res.status(201).json(serializeStaffUser(staffUser));
  } catch (err) {
    if (isUniqueConstraintError(err)) return res.status(409).json({ error: `Username "${username}" is already taken.` });
    throw err;
  }
});

adminPrivilegesRouter.post<{ id: string }>("/staff-users/:id/categories", gate, async (req, res) => {
  const { categoryId } = req.body as { categoryId?: unknown };
  if (typeof categoryId !== "string" || !categoryId) {
    return res.status(400).json({ error: "categoryId is required." });
  }

  try {
    await prisma.staffUserCategory.create({ data: { staffUserId: req.params.id, categoryId } });
    res.status(201).json({ staffUserId: req.params.id, categoryId });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return res.status(409).json({ error: "This staff member is already assigned to this category." });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      return res.status(404).json({ error: "Unknown staff user or category." });
    }
    throw err;
  }
});

adminPrivilegesRouter.delete<{ id: string; categoryId: string }>("/staff-users/:id/categories/:categoryId", gate, async (req, res) => {
  if (await touchesDemoOwner({ staffUserId: req.params.id })) return res.status(403).json({ error: DEMO_OWNER_MESSAGE });
  try {
    await withoutLockout((tx) =>
      tx.staffUserCategory.delete({
        where: { staffUserId_categoryId: { staffUserId: req.params.id, categoryId: req.params.categoryId } },
      })
    );
    res.status(204).end();
  } catch (err) {
    if (err instanceof WouldLockOutError) return res.status(409).json({ error: err.message });
    if (isRecordNotFoundError(err)) {
      return res.status(404).json({ error: "This staff member is not assigned to this category." });
    }
    throw err;
  }
});

adminPrivilegesRouter.get("/privilege-categories", gate, async (_req, res) => {
  const categories = await prisma.privilegeCategory.findMany({
    orderBy: { name: "asc" },
    include: { privileges: { include: { privilege: true } } },
  });
  res.json(
    categories.map((category) => ({
      id: category.id,
      name: category.name,
      privileges: category.privileges.map((p) => ({ id: p.privilege.id, key: p.privilege.key, description: p.privilege.description })),
    }))
  );
});

adminPrivilegesRouter.post("/privilege-categories", gate, async (req, res) => {
  const { name } = req.body as { name?: unknown };
  if (typeof name !== "string" || !name) {
    return res.status(400).json({ error: "name is required." });
  }

  try {
    const category = await prisma.privilegeCategory.create({ data: { name } });
    res.status(201).json({ id: category.id, name: category.name, privileges: [] });
  } catch (err) {
    if (isUniqueConstraintError(err)) return res.status(409).json({ error: `A category named "${name}" already exists.` });
    throw err;
  }
});

adminPrivilegesRouter.patch<{ id: string }>("/privilege-categories/:id", gate, async (req, res) => {
  if (await touchesDemoOwner({ categoryId: req.params.id })) return res.status(403).json({ error: DEMO_OWNER_MESSAGE });
  const { name } = req.body as { name?: unknown };
  if (typeof name !== "string" || !name) {
    return res.status(400).json({ error: "name is required." });
  }

  try {
    const category = await prisma.privilegeCategory.update({ where: { id: req.params.id }, data: { name } });
    res.json({ id: category.id, name: category.name });
  } catch (err) {
    if (isRecordNotFoundError(err)) return res.status(404).json({ error: "Unknown privilege category." });
    if (isUniqueConstraintError(err)) return res.status(409).json({ error: `A category named "${name}" already exists.` });
    throw err;
  }
});

adminPrivilegesRouter.post<{ id: string }>("/privilege-categories/:id/privileges", gate, async (req, res) => {
  const { privilegeKey } = req.body as { privilegeKey?: unknown };
  if (typeof privilegeKey !== "string" || !privilegeKey) {
    return res.status(400).json({ error: "privilegeKey is required." });
  }

  const privilege = await prisma.privilege.findUnique({ where: { key: privilegeKey } });
  if (!privilege) {
    return res.status(404).json({ error: `Unknown privilege key "${privilegeKey}".` });
  }

  try {
    await prisma.privilegeCategoryPrivilege.create({
      data: { categoryId: req.params.id, privilegeId: privilege.id },
    });
    res.status(201).json({ categoryId: req.params.id, privilegeKey });
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return res.status(409).json({ error: "This category already includes this privilege." });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003") {
      return res.status(404).json({ error: "Unknown privilege category." });
    }
    throw err;
  }
});

adminPrivilegesRouter.delete<{ id: string; privilegeKey: string }>("/privilege-categories/:id/privileges/:privilegeKey", gate, async (req, res) => {
  if (await touchesDemoOwner({ categoryId: req.params.id })) return res.status(403).json({ error: DEMO_OWNER_MESSAGE });
  const privilege = await prisma.privilege.findUnique({ where: { key: req.params.privilegeKey } });
  if (!privilege) {
    return res.status(404).json({ error: `Unknown privilege key "${req.params.privilegeKey}".` });
  }

  try {
    await withoutLockout((tx) =>
      tx.privilegeCategoryPrivilege.delete({
        where: { categoryId_privilegeId: { categoryId: req.params.id, privilegeId: privilege.id } },
      })
    );
    res.status(204).end();
  } catch (err) {
    if (err instanceof WouldLockOutError) return res.status(409).json({ error: err.message });
    if (isRecordNotFoundError(err)) {
      return res.status(404).json({ error: "This category does not include this privilege." });
    }
    throw err;
  }
});
