// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "manage-privileges-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

async function creds() {
  return { staffUsername: managerUsername, staffPassword };
}

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);

  // Every canonical privilege must exist for this file's own tests (e.g.
  // assigning VOID_TAB/REFUND to a category, listing the full set) —
  // don't rely on other test files' fixtures to have created them first.
  // The Privilege table is shared across this suite's real-Postgres test
  // database and never cleared between files (see staffBootstrap.test.ts),
  // but cross-file execution order isn't guaranteed, so a prior local
  // pass that happened to run after those files is not something to
  // depend on.
  for (const key of Object.values(PRIVILEGE_KEYS)) {
    await prisma.privilege.upsert({ where: { key }, update: {}, create: { key, description: "test" } });
  }

  const privilege = await prisma.privilege.findUniqueOrThrow({ where: { key: PRIVILEGE_KEYS.MANAGE_PRIVILEGES } });
  const category = await prisma.privilegeCategory.create({ data: { name: `Manage Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

  managerUsername = `manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });

  unprivilegedUsername = `unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("privilege administration routes", () => {
  it("rejects every route with 401 when no staff credentials are provided", async () => {
    await request(app).get("/api/admin/privileges").expect(401);
    await request(app).get("/api/admin/staff-users").expect(401);
    await request(app).post("/api/admin/staff-users").send({ username: "x", password: "y" }).expect(401);
    await request(app).get("/api/admin/privilege-categories").expect(401);
    await request(app).post("/api/admin/privilege-categories").send({ name: "x" }).expect(401);
  });

  it("rejects every route with 403 when credentials are valid but lack MANAGE_PRIVILEGES", async () => {
    const res = await request(app)
      .get("/api/admin/privileges")
      .send({ staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
    expect(res.body.error).toMatch(/MANAGE_PRIVILEGES/);
  });

  it("lists the fixed set of canonical privileges", async () => {
    const res = await request(app).get("/api/admin/privileges").send(await creds()).expect(200);
    const keys = res.body.map((p: any) => p.key);
    expect(keys).toEqual(expect.arrayContaining(Object.values(PRIVILEGE_KEYS)));
  });

  describe("staff users", () => {
    it("creates a staff user without exposing a password hash", async () => {
      const username = `new-staff-${randomUUID()}`;
      const res = await request(app)
        .post("/api/admin/staff-users")
        .send({ ...(await creds()), username, password: "some-password" })
        .expect(201);

      expect(res.body.username).toBe(username);
      expect(res.body.active).toBe(true);
      expect(res.body.passwordHash).toBeUndefined();
    });

    it("rejects a duplicate username with 409", async () => {
      const username = `dup-staff-${randomUUID()}`;
      await request(app)
        .post("/api/admin/staff-users")
        .send({ ...(await creds()), username, password: "some-password" })
        .expect(201);

      const res = await request(app)
        .post("/api/admin/staff-users")
        .send({ ...(await creds()), username, password: "some-other-password" })
        .expect(409);
      expect(res.body.error).toMatch(/already taken/i);
    });

    it("requires both username and password", async () => {
      await request(app).post("/api/admin/staff-users").send({ ...(await creds()), password: "x" }).expect(400);
      await request(app).post("/api/admin/staff-users").send({ ...(await creds()), username: "x" }).expect(400);
    });

    it("lists staff users with their assigned categories", async () => {
      const res = await request(app).get("/api/admin/staff-users").send(await creds()).expect(200);
      const manager = res.body.find((u: any) => u.username === managerUsername);
      expect(manager.categories.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("privilege categories", () => {
    it("creates, lists, and renames a category", async () => {
      const name = `Category ${randomUUID()}`;
      const created = await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name })
        .expect(201);
      expect(created.body.name).toBe(name);
      expect(created.body.privileges).toEqual([]);

      const listed = await request(app).get("/api/admin/privilege-categories").send(await creds()).expect(200);
      expect(listed.body.some((c: any) => c.id === created.body.id)).toBe(true);

      const renamed = `${name} Renamed`;
      const patched = await request(app)
        .patch(`/api/admin/privilege-categories/${created.body.id}`)
        .send({ ...(await creds()), name: renamed })
        .expect(200);
      expect(patched.body.name).toBe(renamed);
    });

    it("returns 404 renaming an unknown category", async () => {
      await request(app)
        .patch("/api/admin/privilege-categories/00000000-0000-0000-0000-000000000000")
        .send({ ...(await creds()), name: "whatever" })
        .expect(404);
    });

    it("rejects a duplicate category name with 409", async () => {
      const name = `Dup Category ${randomUUID()}`;
      await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name })
        .expect(201);

      const res = await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name })
        .expect(409);
      expect(res.body.error).toMatch(/already exists/i);
    });

    it("assigns and removes a privilege on a category", async () => {
      const category = await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name: `Assign Test ${randomUUID()}` })
        .expect(201);

      await request(app)
        .post(`/api/admin/privilege-categories/${category.body.id}/privileges`)
        .send({ ...(await creds()), privilegeKey: PRIVILEGE_KEYS.VOID_TAB })
        .expect(201);

      const afterAssign = await request(app).get("/api/admin/privilege-categories").send(await creds()).expect(200);
      const found = afterAssign.body.find((c: any) => c.id === category.body.id);
      expect(found.privileges.map((p: any) => p.key)).toContain(PRIVILEGE_KEYS.VOID_TAB);

      await request(app)
        .delete(`/api/admin/privilege-categories/${category.body.id}/privileges/${PRIVILEGE_KEYS.VOID_TAB}`)
        .send(await creds())
        .expect(204);

      const afterRemove = await request(app).get("/api/admin/privilege-categories").send(await creds()).expect(200);
      const foundAfter = afterRemove.body.find((c: any) => c.id === category.body.id);
      expect(foundAfter.privileges.map((p: any) => p.key)).not.toContain(PRIVILEGE_KEYS.VOID_TAB);
    });

    it("rejects assigning an unknown privilege key with 404", async () => {
      const category = await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name: `Unknown Privilege Test ${randomUUID()}` })
        .expect(201);

      await request(app)
        .post(`/api/admin/privilege-categories/${category.body.id}/privileges`)
        .send({ ...(await creds()), privilegeKey: "NOT_A_REAL_PRIVILEGE" })
        .expect(404);
    });

    it("rejects assigning the same privilege twice with 409", async () => {
      const category = await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name: `Double Assign Test ${randomUUID()}` })
        .expect(201);

      await request(app)
        .post(`/api/admin/privilege-categories/${category.body.id}/privileges`)
        .send({ ...(await creds()), privilegeKey: PRIVILEGE_KEYS.REFUND })
        .expect(201);

      await request(app)
        .post(`/api/admin/privilege-categories/${category.body.id}/privileges`)
        .send({ ...(await creds()), privilegeKey: PRIVILEGE_KEYS.REFUND })
        .expect(409);
    });
  });

  describe("staff user category assignment", () => {
    it("assigns and removes a category from a staff user", async () => {
      const username = `assignee-${randomUUID()}`;
      const staffUser = await request(app)
        .post("/api/admin/staff-users")
        .send({ ...(await creds()), username, password: "some-password" })
        .expect(201);

      const category = await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name: `Staff Assign Test ${randomUUID()}` })
        .expect(201);

      await request(app)
        .post(`/api/admin/staff-users/${staffUser.body.id}/categories`)
        .send({ ...(await creds()), categoryId: category.body.id })
        .expect(201);

      const afterAssign = await request(app).get("/api/admin/staff-users").send(await creds()).expect(200);
      const foundUser = afterAssign.body.find((u: any) => u.id === staffUser.body.id);
      expect(foundUser.categories.map((c: any) => c.id)).toContain(category.body.id);

      await request(app)
        .delete(`/api/admin/staff-users/${staffUser.body.id}/categories/${category.body.id}`)
        .send(await creds())
        .expect(204);

      const afterRemove = await request(app).get("/api/admin/staff-users").send(await creds()).expect(200);
      const foundUserAfter = afterRemove.body.find((u: any) => u.id === staffUser.body.id);
      expect(foundUserAfter.categories.map((c: any) => c.id)).not.toContain(category.body.id);
    });

    it("rejects assigning the same category twice with 409", async () => {
      const username = `double-assignee-${randomUUID()}`;
      const staffUser = await request(app)
        .post("/api/admin/staff-users")
        .send({ ...(await creds()), username, password: "some-password" })
        .expect(201);
      const category = await request(app)
        .post("/api/admin/privilege-categories")
        .send({ ...(await creds()), name: `Double Staff Assign Test ${randomUUID()}` })
        .expect(201);

      await request(app)
        .post(`/api/admin/staff-users/${staffUser.body.id}/categories`)
        .send({ ...(await creds()), categoryId: category.body.id })
        .expect(201);
      await request(app)
        .post(`/api/admin/staff-users/${staffUser.body.id}/categories`)
        .send({ ...(await creds()), categoryId: category.body.id })
        .expect(409);
    });

    it("returns 404 removing a category the staff member isn't assigned to", async () => {
      const username = `no-category-${randomUUID()}`;
      const staffUser = await request(app)
        .post("/api/admin/staff-users")
        .send({ ...(await creds()), username, password: "some-password" })
        .expect(201);

      await request(app)
        .delete(`/api/admin/staff-users/${staffUser.body.id}/categories/00000000-0000-0000-0000-000000000000`)
        .send(await creds())
        .expect(404);
    });
  });
});

describe("privilege administration input guards", () => {
  async function newCategory() {
    const res = await request(app).post("/api/admin/privilege-categories").send({ ...(await creds()), name: `Guard ${randomUUID()}` }).expect(201);
    return res.body as { id: string; name: string };
  }

  it("requires the identifying field on every write", async () => {
    const c = await creds();
    const category = await newCategory();
    const staff = await prisma.staffUser.findUniqueOrThrow({ where: { username: unprivilegedUsername } });
    await request(app).post(`/api/admin/staff-users/${staff.id}/categories`).send(c).expect(400);
    await request(app).post("/api/admin/privilege-categories").send(c).expect(400);
    await request(app).patch(`/api/admin/privilege-categories/${category.id}`).send(c).expect(400);
    await request(app).post(`/api/admin/privilege-categories/${category.id}/privileges`).send(c).expect(400);
  });

  it("returns 404, not a 500, when assigning an unknown category or to an unknown staff user", async () => {
    const c = await creds();
    const category = await newCategory();
    const staff = await prisma.staffUser.findUniqueOrThrow({ where: { username: unprivilegedUsername } });
    await request(app).post(`/api/admin/staff-users/${staff.id}/categories`).send({ ...c, categoryId: randomUUID() }).expect(404);
    await request(app).post(`/api/admin/staff-users/${randomUUID()}/categories`).send({ ...c, categoryId: category.id }).expect(404);
  });

  it("returns 404, not a 500, when adding a privilege to an unknown category", async () => {
    await request(app)
      .post(`/api/admin/privilege-categories/${randomUUID()}/privileges`)
      .send({ ...(await creds()), privilegeKey: PRIVILEGE_KEYS.VOID_TAB })
      .expect(404);
  });

  it("refuses to rename a category onto another category's name", async () => {
    const [a, b] = [await newCategory(), await newCategory()];
    await request(app).patch(`/api/admin/privilege-categories/${a.id}`).send({ ...(await creds()), name: b.name }).expect(409);
  });

  it("returns 404 removing an unknown privilege key, or one the category doesn't include", async () => {
    const c = await creds();
    const category = await newCategory();
    await request(app).delete(`/api/admin/privilege-categories/${category.id}/privileges/NOT_A_REAL_KEY`).send(c).expect(404);
    await request(app).delete(`/api/admin/privilege-categories/${category.id}/privileges/${PRIVILEGE_KEYS.VOID_TAB}`).send(c).expect(404);
  });
});

describe("Staff screen support", () => {
  it("loads accounts, roles and privileges in one privileged POST", async () => {
    await request(app).post("/api/admin/staff-overview").send({}).expect(401);
    const res = await request(app).post("/api/admin/staff-overview").send(await creds()).expect(200);
    expect(res.body.staffUsers.some((u: { username: string }) => u.username === managerUsername)).toBe(true);
    expect(res.body.privileges.map((p: { key: string }) => p.key)).toContain(PRIVILEGE_KEYS.MANAGE_PAYMENTS);
    expect(res.body.categories.length).toBeGreaterThan(0);
  });

  it("insists on a password of at least 8 characters", async () => {
    await request(app).post("/api/admin/staff-users").send({ ...(await creds()), username: `short-${randomUUID()}`, password: "short" }).expect(400);
  });

  it("deactivates an account (it can no longer sign in) and resets a password", async () => {
    const username = `leaver-${randomUUID()}`;
    const created = await request(app)
      .post("/api/admin/staff-users")
      .send({ ...(await creds()), username, password: "first-password" })
      .expect(201);

    await request(app).patch(`/api/admin/staff-users/${created.body.id}`).send({ ...(await creds()), password: "second-password" }).expect(200);
    const user = await prisma.staffUser.findUniqueOrThrow({ where: { id: created.body.id } });
    const { verifyPassword } = await import("../../src/staff/passwordHashing.js");
    expect(await verifyPassword("second-password", user.passwordHash)).toBe(true);

    const res = await request(app).patch(`/api/admin/staff-users/${created.body.id}`).send({ ...(await creds()), active: false }).expect(200);
    expect(res.body.active).toBe(false);
    await request(app)
      .post("/api/admin/staff-overview")
      .send({ staffUsername: username, staffPassword: "second-password" })
      .expect(401);
  });

  it("won't let the last account able to manage staff be deactivated", async () => {
    const me = await prisma.staffUser.findUniqueOrThrow({ where: { username: managerUsername } });
    const others = await prisma.staffUser.findMany({
      where: {
        active: true,
        id: { not: me.id },
        categories: { some: { category: { privileges: { some: { privilege: { key: PRIVILEGE_KEYS.MANAGE_PRIVILEGES } } } } } },
      },
      select: { id: true },
    });
    await prisma.staffUser.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { active: false } });
    try {
      const res = await request(app).patch(`/api/admin/staff-users/${me.id}`).send({ ...(await creds()), active: false }).expect(409);
      expect(res.body.error).toMatch(/nobody able to manage staff/);
      expect((await prisma.staffUser.findUniqueOrThrow({ where: { id: me.id } })).active).toBe(true);
    } finally {
      await prisma.staffUser.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { active: true } });
    }
  });
});
