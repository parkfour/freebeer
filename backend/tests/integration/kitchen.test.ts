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

const staffPassword = "kitchen-test-password";
let managerUsername: string;

async function setFlags(update: Record<string, unknown>) {
  await request(app)
    .patch("/api/admin/feature-flags")
    .send({ ...update, staffUsername: managerUsername, staffPassword })
    .expect(200);
}

async function createFoodVariant(name = "Nachos") {
  const item = await prisma.item.create({ data: { name, category: "FOOD", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  return prisma.itemVariant.create({ data: { itemId: item.id, name: "Regular", price: "9.00", volumeOz: null } });
}

async function createDraftVariant() {
  const tapNumber = 830000 + Math.floor(Math.random() * 90000);
  const tap = await prisma.tap.create({
    data: { tapNumber, beerName: "Kitchen Test Beer", style: "Test Style", abv: 5.5, kegCapacityOz: 1984, remainingOz: 1984, active: true },
  });
  const item = await prisma.item.create({ data: { name: "Kitchen Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  return prisma.itemVariant.create({ data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id } });
}

async function openTab() {
  const res = await request(app).post("/api/tabs").send({ tabName: "Kitchen Test Tab" }).expect(201);
  return res.body.id as string;
}

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Kitchen Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `kitchen-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
});

afterEach(async () => {
  await setFlags({ kitchenEnabled: true, kitchenTicketMode: "TABLET" });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("kitchen ticket creation (addOrderItemsToTab hook)", () => {
  it("creates a PENDING KitchenTicket for a FOOD item in TABLET mode", async () => {
    const variant = await createFoodVariant();
    const tabId = await openTab();

    await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [variant.id] }).expect(201);

    const tickets = await prisma.kitchenTicket.findMany({ where: { tabId } });
    expect(tickets).toHaveLength(1);
    expect(tickets[0].status).toBe("PENDING");
  });

  it("never creates a ticket for a non-FOOD item", async () => {
    const variant = await createDraftVariant();
    const tabId = await openTab();

    await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [variant.id] }).expect(201);

    const tickets = await prisma.kitchenTicket.findMany({ where: { tabId } });
    expect(tickets).toHaveLength(0);
  });

  it("creates no ticket in PRINTER-only mode, but the food item still gets added and billed", async () => {
    await setFlags({ kitchenTicketMode: "PRINTER" });
    const variant = await createFoodVariant();
    const tabId = await openTab();

    const res = await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [variant.id] }).expect(201);
    expect(res.body).toHaveLength(1);

    const tickets = await prisma.kitchenTicket.findMany({ where: { tabId } });
    expect(tickets).toHaveLength(0);
  });

  it("creates no ticket when kitchen routing is disabled, but the food item still gets added and billed", async () => {
    await setFlags({ kitchenEnabled: false });
    const variant = await createFoodVariant();
    const tabId = await openTab();

    const res = await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [variant.id] }).expect(201);
    expect(res.body).toHaveLength(1);

    const tickets = await prisma.kitchenTicket.findMany({ where: { tabId } });
    expect(tickets).toHaveLength(0);
  });
});

describe("GET /api/kitchen and PATCH /api/kitchen/:id/complete", () => {
  it("lists pending tickets and completes one", async () => {
    const variant = await createFoodVariant("Pretzel");
    const tabId = await openTab();
    await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [variant.id] }).expect(201);

    const list = await request(app).get("/api/kitchen").expect(200);
    const ticket = list.body.find((t: { tabId: string }) => t.tabId === tabId);
    expect(ticket).toBeDefined();
    expect(ticket.orderItem.variant.item.name).toBe("Pretzel");

    const completed = await request(app).patch(`/api/kitchen/${ticket.id}/complete`).expect(200);
    expect(completed.body.status).toBe("DONE");
    expect(completed.body.completedAt).not.toBeNull();

    const listAfter = await request(app).get("/api/kitchen").expect(200);
    expect(listAfter.body.some((t: { id: string }) => t.id === ticket.id)).toBe(false);
  });

  it("404s completing an unknown ticket, 409s completing an already-DONE one", async () => {
    await request(app).patch(`/api/kitchen/${randomUUID()}/complete`).expect(404);

    const variant = await createFoodVariant("Wings");
    const tabId = await openTab();
    await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [variant.id] }).expect(201);
    const ticket = (await prisma.kitchenTicket.findFirstOrThrow({ where: { tabId } }));

    await request(app).patch(`/api/kitchen/${ticket.id}/complete`).expect(200);
    await request(app).patch(`/api/kitchen/${ticket.id}/complete`).expect(409);
  });
});
