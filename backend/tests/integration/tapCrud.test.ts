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

const staffPassword = "tap-crud-test-password";
let managerUsername: string;
const createdTapIds: string[] = [];
const createdItemIds: string[] = [];
let taxCategoryId: string;

function creds() {
  return { staffUsername: managerUsername, staffPassword };
}

// Randomized, high-range tap numbers so these never collide with another
// test file's fixtures or a real seed in the shared test database.
function randomTapNumber(): number {
  return 700000 + Math.floor(Math.random() * 90000);
}

async function makeTap() {
  const tap = await prisma.tap.create({
    data: { tapNumber: randomTapNumber(), beerName: `Crud ${randomUUID()}`, style: "Lager", abv: 4.8, kegCapacityOz: 1984, remainingOz: 1984 },
  });
  createdTapIds.push(tap.id);
  return tap;
}

beforeAll(async () => {
  taxCategoryId = (await prisma.taxCategory.findFirstOrThrow()).id;
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Tap Crud Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `tap-crud-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash: await hashPassword(staffPassword) } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
});

afterAll(async () => {
  await prisma.itemVariant.deleteMany({ where: { itemId: { in: createdItemIds } } });
  await prisma.item.deleteMany({ where: { id: { in: createdItemIds } } });
  await prisma.tap.deleteMany({ where: { id: { in: createdTapIds } } });
  await prisma.$disconnect();
});

describe("POST /api/taps", () => {
  it("rejects a tap missing required fields", async () => {
    await request(app).post("/api/taps").send({ ...creds(), beerName: "No Number" }).expect(400);
  });

  it("creates a tap, defaulting remainingOz to a full keg and active to true", async () => {
    const res = await request(app)
      .post("/api/taps")
      .send({ ...creds(), tapNumber: randomTapNumber(), beerName: "Fresh Keg", style: "IPA", abv: 6.5, kegCapacityOz: 1984 })
      .expect(201);
    createdTapIds.push(res.body.id);
    expect(res.body).toMatchObject({ remainingOz: 1984, active: true });
  });

  it("returns 409, not a 500, when the tap number is already in use", async () => {
    const existing = await makeTap();
    const res = await request(app)
      .post("/api/taps")
      .send({ ...creds(), tapNumber: existing.tapNumber, beerName: "Dupe", style: "IPA", abv: 6.5, kegCapacityOz: 1984 })
      .expect(409);
    expect(res.body.error).toContain(String(existing.tapNumber));
  });
});

describe("GET /api/taps/:id", () => {
  it("returns 404 for an unknown tap", async () => {
    await request(app).get(`/api/taps/${randomUUID()}`).expect(404);
  });
});

describe("PATCH /api/taps/:id", () => {
  it("updates only the fields provided", async () => {
    const tap = await makeTap();
    const res = await request(app).patch(`/api/taps/${tap.id}`).send({ ...creds(), beerName: "Renamed", active: false }).expect(200);
    expect(res.body).toMatchObject({ beerName: "Renamed", active: false, style: "Lager", remainingOz: 1984 });
  });

  it("returns 404 for an unknown tap", async () => {
    await request(app).patch(`/api/taps/${randomUUID()}`).send({ ...creds(), beerName: "Ghost" }).expect(404);
  });
});

describe("PATCH /api/taps/:id/volume", () => {
  it.each([[-1], ["100"], [null]])("rejects remainingOz = %j", async (remainingOz) => {
    const tap = await makeTap();
    await request(app).patch(`/api/taps/${tap.id}/volume`).send({ ...creds(), remainingOz }).expect(400);
  });

  it("sets the remaining volume (e.g. after a keg change)", async () => {
    const tap = await makeTap();
    const res = await request(app).patch(`/api/taps/${tap.id}/volume`).send({ ...creds(), remainingOz: 0 }).expect(200);
    expect(res.body.remainingOz).toBe(0);
  });

  it("returns 404 for an unknown tap", async () => {
    await request(app).patch(`/api/taps/${randomUUID()}/volume`).send({ ...creds(), remainingOz: 10 }).expect(404);
  });
});

describe("DELETE /api/taps/:id", () => {
  it("deletes the tap but keeps menu variants that pointed at it", async () => {
    const tap = await makeTap();
    const item = await prisma.item.create({
      data: { name: `Crud Item ${randomUUID()}`, category: "DRAFT", taxCategoryId, variants: { create: { name: "Pint", price: 7, volumeOz: 16, associatedTapId: tap.id } } },
      include: { variants: true },
    });
    createdItemIds.push(item.id);

    await request(app).delete(`/api/taps/${tap.id}`).send(creds()).expect(204);

    await request(app).get(`/api/taps/${tap.id}`).expect(404);
    const variant = await prisma.itemVariant.findUniqueOrThrow({ where: { id: item.variants[0].id } });
    expect(variant.associatedTapId).toBeNull();
  });

  it("returns 404 for an unknown tap", async () => {
    await request(app).delete(`/api/taps/${randomUUID()}`).send(creds()).expect(404);
  });
});

describe("PATCH /api/items/:id/tax-category", () => {
  async function makeItem() {
    const item = await prisma.item.create({ data: { name: `Tax Item ${randomUUID()}`, category: "FOOD", taxCategoryId } });
    createdItemIds.push(item.id);
    return item;
  }

  it("requires privileged credentials", async () => {
    const item = await makeItem();
    await request(app).patch(`/api/items/${item.id}/tax-category`).send({ taxCategoryId: randomUUID() }).expect(401);
  });

  it("rejects a missing taxCategoryId", async () => {
    const item = await makeItem();
    await request(app).patch(`/api/items/${item.id}/tax-category`).send(creds()).expect(400);
  });

  it("assigns the item to a tax category", async () => {
    const item = await makeItem();
    const other = await prisma.taxCategory.create({ data: { name: `Test Tax ${randomUUID()}` } });
    const res = await request(app).patch(`/api/items/${item.id}/tax-category`).send({ ...creds(), taxCategoryId: other.id }).expect(200);
    expect(res.body.taxCategory.id).toBe(other.id);
    await prisma.item.update({ where: { id: item.id }, data: { taxCategoryId } });
    await prisma.taxCategory.delete({ where: { id: other.id } });
  });

  it("returns 404 for an unknown item or tax category", async () => {
    const item = await makeItem();
    await request(app).patch(`/api/items/${item.id}/tax-category`).send({ ...creds(), taxCategoryId: randomUUID() }).expect(404);
    await request(app).patch(`/api/items/${randomUUID()}/tax-category`).send({ ...creds(), taxCategoryId: randomUUID() }).expect(404);
  });
});
