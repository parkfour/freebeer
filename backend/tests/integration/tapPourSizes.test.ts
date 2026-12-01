// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "pour-sizes-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

function creds() {
  return { staffUsername: managerUsername, staffPassword };
}

// beerName gets a random suffix — setTapPourSizes finds-or-creates its
// Item by (name, category), and this test suite runs its PUT .../pour-
// sizes calls repeatedly against a long-lived shared DB, so a fixed name
// reused across runs would keep accumulating variants onto the same Item
// under different taps instead of starting fresh each time.
async function makeTap(beerNameBase: string) {
  const tapNumber = 860000 + Math.floor(Math.random() * 90000);
  const beerName = `${beerNameBase} ${randomUUID()}`;
  return prisma.tap.create({
    data: { tapNumber, beerName, style: "Test Style", abv: 5.5, kegCapacityOz: 1984, remainingOz: 1984, active: true },
  });
}

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Pour Sizes Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `pour-sizes-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
  unprivilegedUsername = `pour-sizes-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

beforeEach(async () => {
  // Real, persistent singleton row — reset to all-enabled before each
  // test so flag-flipping tests don't leak into each other or into other
  // files (same pattern adminFeatureFlags.test.ts already establishes).
  await prisma.venueFeatureFlags.deleteMany();
});

afterAll(async () => {
  await prisma.venueFeatureFlags.deleteMany();
  await prisma.$disconnect();
});

describe("gating: tap-mutating routes require staff network + MANAGE_ADMIN_SETTINGS", () => {
  it("GET /api/taps and GET /api/taps/:id stay open with no credentials", async () => {
    const tap = await makeTap("Gating Test Beer");
    await request(app).get("/api/taps").expect(200);
    await request(app).get(`/api/taps/${tap.id}`).expect(200);
  });

  it("POST /api/taps is rejected with no credentials", async () => {
    await request(app)
      .post("/api/taps")
      .send({ tapNumber: 999999, beerName: "x", style: "x", abv: 5, kegCapacityOz: 100 })
      .expect(401);
  });

  it("PATCH /api/taps/:id/volume is rejected without MANAGE_ADMIN_SETTINGS", async () => {
    const tap = await makeTap("Gating Volume Beer");
    await request(app)
      .patch(`/api/taps/${tap.id}/volume`)
      .send({ remainingOz: 100, staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("DELETE /api/taps/:id is rejected from outside the staff network", async () => {
    const tap = await makeTap("Gating Delete Beer");
    await request(app)
      .delete(`/api/taps/${tap.id}`)
      .send(creds())
      .set("X-Forwarded-For", "8.8.8.8")
      .expect(403);
  });

  it("PUT /api/taps/:id/pour-sizes requires MANAGE_ADMIN_SETTINGS", async () => {
    const tap = await makeTap("Gating Pour Sizes Beer");
    await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7 }, staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });
});

describe("PUT /api/taps/:id/pour-sizes", () => {
  it("creates the full pour and every optional size present in the input", async () => {
    const tap = await makeTap("Full Setup Beer");
    const res = await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({
        beerName: tap.beerName,
        fullPour: { volumeOz: 20, price: 8 },
        halfPourPrice: 4,
        quarterPourPrice: 2,
        crowlerPrice: 14,
        growlerPrice: 22,
        flightPrice: 3,
        ...creds(),
      })
      .expect(200);

    const byType = Object.fromEntries(res.body.map((v: { pourSizeType: string; volumeOz: number; price: string }) => [v.pourSizeType, v]));
    expect(Number(byType.FULL_POUR.volumeOz)).toBe(20);
    expect(Number(byType.FULL_POUR.price)).toBe(8);
    expect(Number(byType.HALF_POUR.volumeOz)).toBe(10); // half of THIS tap's 20oz full pour, not a fixed 8oz
    expect(Number(byType.HALF_POUR.price)).toBe(4);
    expect(Number(byType.QUARTER_POUR.volumeOz)).toBe(5);
    expect(Number(byType.CROWLER.volumeOz)).toBe(32); // fixed real container size, unrelated to the 20oz full pour
    expect(Number(byType.GROWLER.volumeOz)).toBe(64);
    expect(Number(byType.FLIGHT.volumeOz)).toBe(4);
  });

  it("omitting an optional size deletes its previously-created variant", async () => {
    const tap = await makeTap("Shrinking Setup Beer");
    await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7 }, halfPourPrice: 3.5, ...creds() })
      .expect(200);

    const res = await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7 }, ...creds() })
      .expect(200);

    const types = res.body.map((v: { pourSizeType: string }) => v.pourSizeType);
    expect(types).toEqual(["FULL_POUR"]);
    const remaining = await prisma.itemVariant.findMany({ where: { associatedTapId: tap.id } });
    expect(remaining).toHaveLength(1);
  });

  it("re-saving updates the existing full-pour variant rather than duplicating it", async () => {
    const tap = await makeTap("Repeat Setup Beer");
    await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7 }, ...creds() })
      .expect(200);
    await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7.5 }, ...creds() })
      .expect(200);

    const variants = await prisma.itemVariant.findMany({ where: { associatedTapId: tap.id, pourSizeType: "FULL_POUR" } });
    expect(variants).toHaveLength(1);
    expect(Number(variants[0].price)).toBe(7.5);
  });

  it("rejects an invalid full pour", async () => {
    const tap = await makeTap("Invalid Setup Beer");
    await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: -1, price: 7 }, ...creds() })
      .expect(400);
  });
});

describe("disabled pour sizes are filtered from menu responses and hard-blocked at order time", () => {
  it("GET /api/items and GET /api/guest/menu drop a disabled type but never drop full pour", async () => {
    const tap = await makeTap("Filter Test Beer");
    await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7 }, halfPourPrice: 3.5, flightPrice: 2.5, ...creds() })
      .expect(200);

    await request(app).patch("/api/admin/feature-flags").send({ halfPoursEnabled: false, ...creds() }).expect(200);

    const itemsRes = await request(app).get("/api/items").expect(200);
    const item = itemsRes.body.find((i: { name: string }) => i.name === tap.beerName);
    const types = item.variants.map((v: { pourSizeType: string }) => v.pourSizeType).sort();
    expect(types).toEqual(["FLIGHT", "FULL_POUR"]);

    const menuRes = await request(app).get("/api/guest/menu").expect(200);
    const menuItem = menuRes.body.items.find((i: { name: string }) => i.name === tap.beerName);
    const menuTypes = menuItem.variants.map((v: { pourSizeType: string }) => v.pourSizeType).sort();
    expect(menuTypes).toEqual(["FLIGHT", "FULL_POUR"]);
  });

  it("ordering a disabled pour size 403s even though the tab is otherwise open", async () => {
    const tap = await makeTap("Hard Block Test Beer");
    const setupRes = await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7 }, crowlerPrice: 14, ...creds() })
      .expect(200);
    const crowlerVariant = setupRes.body.find((v: { pourSizeType: string }) => v.pourSizeType === "CROWLER");

    await request(app).patch("/api/admin/feature-flags").send({ crowlersEnabled: false, ...creds() }).expect(200);

    const tab = await prisma.tab.create({ data: { tabName: "Hard Block Tab", status: "OPEN" } });
    const res = await request(app)
      .post(`/api/tabs/${tab.id}/order-items`)
      .send({ variantIds: [crowlerVariant.id] })
      .expect(403);
    expect(res.body.error).toMatch(/disabled/i);
  });

  it("full pour can never be blocked, even with every other flag off", async () => {
    const tap = await makeTap("Never Blocked Beer");
    const setupRes = await request(app)
      .put(`/api/taps/${tap.id}/pour-sizes`)
      .send({ beerName: tap.beerName, fullPour: { volumeOz: 16, price: 7 }, ...creds() })
      .expect(200);
    const fullPourVariant = setupRes.body[0];

    await request(app)
      .patch("/api/admin/feature-flags")
      .send({ flightsEnabled: false, crowlersEnabled: false, growlersEnabled: false, halfPoursEnabled: false, quarterPoursEnabled: false, ...creds() })
      .expect(200);

    const tab = await prisma.tab.create({ data: { tabName: "Never Blocked Tab", status: "OPEN" } });
    await request(app).post(`/api/tabs/${tab.id}/order-items`).send({ variantIds: [fullPourVariant.id] }).expect(201);
  });
});
