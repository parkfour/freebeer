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

// PATCH /api/taps/:id is gated (MANAGE_ADMIN_SETTINGS — see taps.ts) as
// of the pour-size-toggles work; PATCH /api/items/:id stays ungated
// (unchanged, narrowly scoped to description/internalNotes).
const staffPassword = "catalog-desc-test-password";
let managerUsername: string;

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
  const category = await prisma.privilegeCategory.create({ data: { name: `Catalog Desc Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `catalog-desc-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
});

async function createFixtureTap() {
  const tapNumber = 700000 + Math.floor(Math.random() * 100000);
  return prisma.tap.create({
    data: { tapNumber, beerName: `Catalog Desc Beer ${tapNumber}`, style: "Test", abv: 5, kegCapacityOz: 500, remainingOz: 500, active: true },
  });
}

async function createFixtureItem() {
  return prisma.item.create({ data: { name: `Catalog Desc Item ${randomUUID()}`, category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
}

describe("Tap/Item marketing descriptions", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("PATCH /api/taps/:id", () => {
    it("sets description and internalNotes, and they round-trip through GET", async () => {
      const tap = await createFixtureTap();

      const patchRes = await request(app)
        .patch(`/api/taps/${tap.id}`)
        .send({ description: "Bright and citrusy, brewed with Citra hops.", internalNotes: "Watch this keg — pours foamy when cold.", ...creds() })
        .expect(200);

      expect(patchRes.body.description).toBe("Bright and citrusy, brewed with Citra hops.");
      expect(patchRes.body.internalNotes).toBe("Watch this keg — pours foamy when cold.");

      const getRes = await request(app).get(`/api/taps/${tap.id}`).expect(200);
      expect(getRes.body.description).toBe("Bright and citrusy, brewed with Citra hops.");
      expect(getRes.body.internalNotes).toBe("Watch this keg — pours foamy when cold.");
    });

    it("leaves description/internalNotes untouched when omitted from a partial update", async () => {
      const tap = await createFixtureTap();
      await request(app).patch(`/api/taps/${tap.id}`).send({ description: "Original text.", ...creds() }).expect(200);

      const res = await request(app).patch(`/api/taps/${tap.id}`).send({ active: false, ...creds() }).expect(200);
      expect(res.body.description).toBe("Original text.");
      expect(res.body.active).toBe(false);
    });

    it("returns 404 for an unknown tap id", async () => {
      await request(app)
        .patch("/api/taps/00000000-0000-0000-0000-000000000000")
        .send({ description: "x", ...creds() })
        .expect(404);
    });
  });

  describe("PATCH /api/items/:id", () => {
    it("sets description and internalNotes, and they round-trip through GET", async () => {
      const item = await createFixtureItem();

      const patchRes = await request(app)
        .patch(`/api/items/${item.id}`)
        .send({ description: "Soft, cozy, and screen-printed locally.", internalNotes: "Only 3 left in size L." })
        .expect(200);

      expect(patchRes.body.description).toBe("Soft, cozy, and screen-printed locally.");
      expect(patchRes.body.internalNotes).toBe("Only 3 left in size L.");
      expect(Array.isArray(patchRes.body.variants)).toBe(true);

      const getRes = await request(app).get("/api/items").expect(200);
      const found = getRes.body.find((i: { id: string }) => i.id === item.id);
      expect(found.description).toBe("Soft, cozy, and screen-printed locally.");
      expect(found.internalNotes).toBe("Only 3 left in size L.");
    });

    it("does not require name/category/pricing fields — narrowly scoped to description/internalNotes", async () => {
      const item = await createFixtureItem();
      const res = await request(app).patch(`/api/items/${item.id}`).send({ description: "Just the marketing text." }).expect(200);
      expect(res.body.name).toBe(item.name); // untouched
      expect(res.body.description).toBe("Just the marketing text.");
    });

    it("returns 404 for an unknown item id", async () => {
      await request(app)
        .patch("/api/items/00000000-0000-0000-0000-000000000000")
        .send({ description: "x" })
        .expect(404);
    });
  });

  it("flows through GET /api/guest/menu for both taps and items", async () => {
    const tap = await createFixtureTap();
    await request(app).patch(`/api/taps/${tap.id}`).send({ description: "On the public menu now.", ...creds() }).expect(200);
    const item = await createFixtureItem();
    await request(app).patch(`/api/items/${item.id}`).send({ description: "Also on the public menu now." }).expect(200);

    const menuRes = await request(app).get("/api/guest/menu").expect(200);
    const foundTap = menuRes.body.taps.find((t: { id: string }) => t.id === tap.id);
    const foundItem = menuRes.body.items.find((i: { id: string }) => i.id === item.id);
    expect(foundTap.description).toBe("On the public menu now.");
    expect(foundItem.description).toBe("Also on the public menu now.");
  });

  describe("internalNotes is never sent to a guest, at any depth", () => {
    it("is stripped from GET /api/guest/menu — visible in the field-scoped routes but absent from the raw response", async () => {
      const tap = await createFixtureTap();
      await request(app).patch(`/api/taps/${tap.id}`).send({ internalNotes: "Staff-only tap note.", ...creds() }).expect(200);
      const item = await createFixtureItem();
      await request(app).patch(`/api/items/${item.id}`).send({ internalNotes: "Staff-only item note." }).expect(200);

      const menuRes = await request(app).get("/api/guest/menu").expect(200);
      const foundTap = menuRes.body.taps.find((t: { id: string }) => t.id === tap.id);
      const foundItem = menuRes.body.items.find((i: { id: string }) => i.id === item.id);
      expect(foundTap.internalNotes).toBeUndefined();
      expect(foundItem.internalNotes).toBeUndefined();
      expect(JSON.stringify(menuRes.body)).not.toContain("Staff-only");
    });

    it("is stripped from a tab's nested order-item/order-request variants (GET /api/guest/tabs/:id and GET /api/guest/tables/:qrToken/tab)", async () => {
      const tap = await createFixtureTap();
      await request(app).patch(`/api/taps/${tap.id}`).send({ internalNotes: "Nested tap note.", ...creds() }).expect(200);
      const item = await createFixtureItem();
      await request(app).patch(`/api/items/${item.id}`).send({ internalNotes: "Nested item note." }).expect(200);
      const variant = await prisma.itemVariant.create({
        data: { itemId: item.id, name: "Test Variant", price: "5.00", volumeOz: null, associatedTapId: tap.id },
      });

      const table = await prisma.table.create({ data: { tableNumber: 800000 + Math.floor(Math.random() * 100000), qrToken: randomUUID() } });
      const tab = await prisma.tab.create({ data: { tabName: "Internal Notes Leak Test", tableNumber: table.tableNumber, status: "OPEN" } });
      await prisma.orderItem.create({ data: { tabId: tab.id, variantId: variant.id, price: "5.00", volumeOzDeducted: 0 } });

      const tabRes = await request(app).get(`/api/guest/tabs/${tab.id}`).expect(200);
      expect(JSON.stringify(tabRes.body)).not.toContain("Nested tap note");
      expect(JSON.stringify(tabRes.body)).not.toContain("Nested item note");

      const tableRes = await request(app).get(`/api/guest/tables/${table.qrToken}/tab`).expect(200);
      expect(JSON.stringify(tableRes.body)).not.toContain("Nested tap note");
      expect(JSON.stringify(tableRes.body)).not.toContain("Nested item note");
    });

    it("stays available to staff via the plain (non-guest) endpoints", async () => {
      const tap = await createFixtureTap();
      await request(app).patch(`/api/taps/${tap.id}`).send({ internalNotes: "Staff should still see this.", ...creds() }).expect(200);

      const res = await request(app).get(`/api/taps/${tap.id}`).expect(200);
      expect(res.body.internalNotes).toBe("Staff should still see this.");
    });
  });
});
