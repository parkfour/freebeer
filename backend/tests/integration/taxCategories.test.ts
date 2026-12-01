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

const staffPassword = "tax-category-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

function creds() {
  return { staffUsername: managerUsername, staffPassword };
}

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Tax Category Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `tax-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
  unprivilegedUsername = `tax-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/admin/tax-categories", () => {
  it("lists categories with no privilege required, including the seeded default", async () => {
    const res = await request(app).get("/api/admin/tax-categories").expect(200);
    const standard = res.body.find((c: { name: string }) => c.name === "Standard");
    expect(standard).toBeTruthy();
    expect(standard.taxes.map((t: { amount: string }) => Number(t.amount))).toEqual([8]);
    expect(standard.isDefault).toBe(true);
  });
});

describe("POST /api/admin/tax-categories", () => {
  it("rejects with no staff credentials", async () => {
    await request(app).post("/api/admin/tax-categories").send({ name: `Wine ${randomUUID()}` }).expect(401);
  });

  it("rejects a staff member without MANAGE_ADMIN_SETTINGS", async () => {
    await request(app)
      .post("/api/admin/tax-categories")
      .send({ name: `Wine ${randomUUID()}`, staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("creates a category with a manager's credentials", async () => {
    const name = `Wine ${randomUUID()}`;
    const res = await request(app)
      .post("/api/admin/tax-categories")
      .send({ name, ...creds() })
      .expect(201);
    expect(res.body.name).toBe(name);
    expect(res.body.taxes).toEqual([]);
    expect(res.body.isDefault).toBe(false);
  });

  it("creates a category charging the chosen taxes", async () => {
    const tax = await prisma.tax.create({ data: { name: `Wine excise ${randomUUID()}`, amount: 3 } });
    const res = await request(app)
      .post("/api/admin/tax-categories")
      .send({ name: `Wine ${randomUUID()}`, taxIds: [tax.id], ...creds() })
      .expect(201);
    expect(res.body.taxes.map((t: { id: string }) => t.id)).toEqual([tax.id]);
  });

  it("rejects taxIds that aren't a list of existing taxes", async () => {
    for (const taxIds of ["nope", [42], ["00000000-0000-0000-0000-000000000099"]]) {
      await request(app)
        .post("/api/admin/tax-categories")
        .send({ name: `Bad Taxes ${randomUUID()}`, taxIds, ...creds() })
        .expect(400);
    }
  });

  it("rejects an empty name", async () => {
    await request(app)
      .post("/api/admin/tax-categories")
      .send({ name: "  ", ...creds() })
      .expect(400);
  });

  it("creating a new category as default unsets the previous default", async () => {
    const nameA = `Default A ${randomUUID()}`;
    const a = await request(app)
      .post("/api/admin/tax-categories")
      .send({ name: nameA, isDefault: true, ...creds() })
      .expect(201);

    const nameB = `Default B ${randomUUID()}`;
    const b = await request(app)
      .post("/api/admin/tax-categories")
      .send({ name: nameB, isDefault: true, ...creds() })
      .expect(201);
    expect(b.body.isDefault).toBe(true);

    const list = await request(app).get("/api/admin/tax-categories").expect(200);
    const refreshedA = list.body.find((c: { id: string }) => c.id === a.body.id);
    expect(refreshedA.isDefault).toBe(false);

    // Restore "Standard" as default so later tests in this file (and
    // any other file relying on it as the seeded fallback) aren't left
    // broken by this test's own cleanup.
    await request(app)
      .patch(`/api/admin/tax-categories/${refreshedA.id}`)
      .send({ isDefault: false, ...creds() })
      .catch(() => {});
    const standard = list.body.find((c: { name: string }) => c.name === "Standard");
    await request(app)
      .patch(`/api/admin/tax-categories/${standard.id}`)
      .send({ isDefault: true, ...creds() })
      .expect(200);
  });
});

describe("PATCH /api/admin/tax-categories/:id", () => {
  it("updates name and replaces the category's taxes", async () => {
    const [state, city] = await Promise.all(
      ["State", "City"].map((n) => prisma.tax.create({ data: { name: `${n} ${randomUUID()}`, amount: 5 } }))
    );
    const created = await request(app)
      .post("/api/admin/tax-categories")
      .send({ name: `To Rename ${randomUUID()}`, taxIds: [state.id], ...creds() })
      .expect(201);
    const newName = `Renamed ${randomUUID()}`;
    const updated = await request(app)
      .patch(`/api/admin/tax-categories/${created.body.id}`)
      .send({ name: newName, taxIds: [city.id], ...creds() })
      .expect(200);
    expect(updated.body.name).toBe(newName);
    expect(updated.body.taxes.map((t: { id: string }) => t.id)).toEqual([city.id]);
  });

  it("404s for an unknown category", async () => {
    await request(app)
      .patch("/api/admin/tax-categories/00000000-0000-0000-0000-000000000099")
      .send({ name: "x", ...creds() })
      .expect(404);
  });

  it("rejects unsetting isDefault on the current default without another taking its place", async () => {
    const standard = (await request(app).get("/api/admin/tax-categories").expect(200)).body.find(
      (c: { name: string }) => c.name === "Standard"
    );
    await request(app)
      .patch(`/api/admin/tax-categories/${standard.id}`)
      .send({ isDefault: false, ...creds() })
      .expect(409);
  });
});

describe("DELETE /api/admin/tax-categories/:id", () => {
  it("rejects deleting the default category", async () => {
    const standard = (await request(app).get("/api/admin/tax-categories").expect(200)).body.find(
      (c: { name: string }) => c.name === "Standard"
    );
    await request(app).delete(`/api/admin/tax-categories/${standard.id}`).send(creds()).expect(409);
  });

  it("rejects deleting a category still assigned to an item", async () => {
    const category = await request(app)
      .post("/api/admin/tax-categories")
      .send({ name: `In Use ${randomUUID()}`, ...creds() })
      .expect(201);
    const item = await prisma.item.create({
      data: { name: `Tax Category Test Item ${randomUUID()}`, category: "MERCH", taxCategoryId: category.body.id, active: true },
    });

    await request(app).delete(`/api/admin/tax-categories/${category.body.id}`).send(creds()).expect(409);

    // Reassign away, then delete succeeds.
    const standard = (await request(app).get("/api/admin/tax-categories").expect(200)).body.find(
      (c: { name: string }) => c.name === "Standard"
    );
    await prisma.item.update({ where: { id: item.id }, data: { taxCategoryId: standard.id } });
    await request(app).delete(`/api/admin/tax-categories/${category.body.id}`).send(creds()).expect(204);
  });

  it("404s for an unknown category", async () => {
    await request(app)
      .delete("/api/admin/tax-categories/00000000-0000-0000-0000-000000000099")
      .send(creds())
      .expect(404);
  });
});

describe("/api/admin/taxes", () => {
  it("lists taxes with no privilege required", async () => {
    const res = await request(app).get("/api/admin/taxes").expect(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it("requires MANAGE_ADMIN_SETTINGS to create a tax", async () => {
    await request(app).post("/api/admin/taxes").send({ name: `Levy ${randomUUID()}`, amount: 1 }).expect(401);
    await request(app)
      .post("/api/admin/taxes")
      .send({ name: `Levy ${randomUUID()}`, amount: 1, staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("creates, edits and retires a tax", async () => {
    const name = `Landlord levy ${randomUUID()}`;
    const created = await request(app)
      .post("/api/admin/taxes")
      .send({ name, kind: "FLAT_PER_ITEM", amount: 0.25, sortOrder: 3, ...creds() })
      .expect(201);
    expect(created.body).toMatchObject({ name, kind: "FLAT_PER_ITEM", amount: "0.25", compound: false, sortOrder: 3, active: true });

    const edited = await request(app)
      .patch(`/api/admin/taxes/${created.body.id}`)
      .send({ kind: "PERCENT", amount: 2.5, compound: true, active: false, ...creds() })
      .expect(200);
    expect(edited.body).toMatchObject({ kind: "PERCENT", amount: "2.5", compound: true, active: false });
  });

  it("rejects bad input", async () => {
    const bad = [
      { amount: 1 },
      { name: "x", amount: -1 },
      { name: "x", amount: 101 },
      { name: "x", amount: 1, kind: "PER_PINT" },
      { name: "x", amount: 1, sortOrder: 1.5 },
      { name: "x", amount: 1, compound: "yes" },
    ];
    for (const body of bad) {
      await request(app).post("/api/admin/taxes").send({ ...body, ...creds() }).expect(400);
    }
  });

  it("rejects a duplicate name, and switching a big flat fee to a percentage over 100", async () => {
    const name = `Dup ${randomUUID()}`;
    const first = await request(app).post("/api/admin/taxes").send({ name, kind: "FLAT_PER_ITEM", amount: 500, ...creds() }).expect(201);
    await request(app).post("/api/admin/taxes").send({ name, amount: 1, ...creds() }).expect(400);
    await request(app).patch(`/api/admin/taxes/${first.body.id}`).send({ kind: "PERCENT", ...creds() }).expect(400);
  });

  it("404s for an unknown tax", async () => {
    await request(app).patch("/api/admin/taxes/00000000-0000-0000-0000-000000000099").send({ active: false, ...creds() }).expect(404);
  });
});
