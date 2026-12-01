// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "flags-enforcement-test-password";
let managerUsername: string;

async function setFlags(update: Record<string, unknown>) {
  await request(app)
    .patch("/api/admin/feature-flags")
    .send({ ...update, staffUsername: managerUsername, staffPassword })
    .expect(200);
}

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Flags Enforcement Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `flags-enforcement-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
});

// Every test in this file flips a real, shared singleton flag row — always
// restore all-enabled defaults afterward so later test files (which all
// assume the defaults) aren't affected by this file's run.
afterEach(async () => {
  await setFlags({ tableServiceEnabled: true, atTableOrderingEnabled: true, kitchenEnabled: true });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("atTableOrderingEnabled = false", () => {
  it("blocks a guest opening a new table tab, but /menu stays reachable", async () => {
    const table = await prisma.table.create({ data: { tableNumber: 800001 + Math.floor(Math.random() * 90000), qrToken: randomUUID() } });
    await setFlags({ atTableOrderingEnabled: false });

    const res = await request(app).post(`/api/guest/tables/${table.qrToken}/tab`).send({ tabName: "Blocked" }).expect(403);
    expect(res.body.error).toMatch(/currently unavailable/);

    await request(app).get("/api/guest/menu").expect(200);
  });

  it("blocks a guest submitting an order request against an already-open tab", async () => {
    const tableNumber = 810001 + Math.floor(Math.random() * 90000);
    const table = await prisma.table.create({ data: { tableNumber, qrToken: randomUUID() } });
    const opened = await request(app).post(`/api/guest/tables/${table.qrToken}/tab`).send({ tabName: "Guest" }).expect(201);

    const item = await prisma.item.create({ data: { name: "Flags Test Item", category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
    const variant = await prisma.itemVariant.create({ data: { itemId: item.id, name: "Widget", price: "5.00", volumeOz: null } });

    await setFlags({ atTableOrderingEnabled: false });
    const res = await request(app)
      .post(`/api/guest/tabs/${opened.body.tab.id}/order-requests`)
      .send({ variantIds: [variant.id] })
      .expect(403);
    expect(res.body.error).toMatch(/currently unavailable/);
  });
});

describe("tableServiceEnabled = false", () => {
  it("blocks GET /api/tables", async () => {
    await setFlags({ tableServiceEnabled: false });
    const res = await request(app).get("/api/tables").expect(403);
    expect(res.body.error).toMatch(/disabled/);
  });

  it("blocks opening a table-linked tab, but a nameless walk-up tab still works", async () => {
    await setFlags({ tableServiceEnabled: false });
    const tableNumber = 820001 + Math.floor(Math.random() * 90000);

    const blocked = await request(app).post("/api/tabs").send({ tabName: "Table X", tableNumber }).expect(403);
    expect(blocked.body.error).toMatch(/disabled/);

    const walkUp = await request(app).post("/api/tabs").send({ tabName: "Counter Tab" }).expect(201);
    expect(walkUp.body.tableNumber).toBeNull();
  });
});

describe("kitchenEnabled = false", () => {
  it("blocks GET /api/kitchen and PATCH /api/kitchen/:id/complete", async () => {
    await setFlags({ kitchenEnabled: false });
    await request(app).get("/api/kitchen").expect(403);
    await request(app).patch(`/api/kitchen/${randomUUID()}/complete`).expect(403);
  });
});
