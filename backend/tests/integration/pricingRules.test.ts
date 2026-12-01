// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";
import { getActiveRules } from "../../src/services/pricingRuleService.js";

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "pricing-rules-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

let tapId: string;
let draftItemId: string;
let pintVariantId: string;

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
  const category = await prisma.privilegeCategory.create({ data: { name: `Pricing Rules Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `pricing-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
  unprivilegedUsername = `pricing-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });

  const tapNumber = 840000 + Math.floor(Math.random() * 90000);
  const tap = await prisma.tap.create({
    data: { tapNumber, beerName: "Pricing Test Beer", style: "Test Style", abv: 5.5, kegCapacityOz: 1984, remainingOz: 1984, active: true },
  });
  tapId = tap.id;
  const item = await prisma.item.create({ data: { name: "Pricing Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  draftItemId = item.id;
  const pint = await prisma.itemVariant.create({
    data: { itemId: item.id, name: "16oz Pint", price: "10.00", volumeOz: 16, associatedTapId: tap.id },
  });
  pintVariantId = pint.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("pricingRuleService.getActiveRules — schedule windows", () => {
  it("a RECURRING rule is active only on its day and within its time window", async () => {
    const now = new Date();
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Happy Hour",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "RECURRING",
        recurringDaysOfWeek: [now.getDay()],
        recurringStartTime: "00:00",
        recurringEndTime: "23:59",
        discountType: "PERCENT_OFF",
        discountValue: "20",
      },
    });

    const active = await getActiveRules(now);
    expect(active.some((r) => r.id === rule.id)).toBe(true);

    const wrongDay = new Date(now);
    wrongDay.setDate(wrongDay.getDate() + 1);
    const inactiveOnWrongDay = await getActiveRules(wrongDay);
    expect(inactiveOnWrongDay.some((r) => r.id === rule.id)).toBe(false);

    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });

  it("a RECURRING rule respects a narrow same-day time window", async () => {
    const now = new Date();
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Narrow Window",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "RECURRING",
        recurringDaysOfWeek: [now.getDay()],
        recurringStartTime: "16:00",
        recurringEndTime: "18:00",
        discountType: "PERCENT_OFF",
        discountValue: "20",
      },
    });

    const inWindow = new Date(now);
    inWindow.setHours(17, 0, 0, 0);
    expect((await getActiveRules(inWindow)).some((r) => r.id === rule.id)).toBe(true);

    const beforeWindow = new Date(now);
    beforeWindow.setHours(10, 0, 0, 0);
    expect((await getActiveRules(beforeWindow)).some((r) => r.id === rule.id)).toBe(false);

    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });

  it("a RECURRING window crossing midnight (start > end) evaluates the wrap correctly", async () => {
    const now = new Date();
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Late Night",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "RECURRING",
        recurringDaysOfWeek: [now.getDay()],
        recurringStartTime: "22:00",
        recurringEndTime: "02:00",
        discountType: "PERCENT_OFF",
        discountValue: "20",
      },
    });

    // Same-day-of-week instants on both sides of the wrap point — this
    // exercises the start>end time-of-day comparison itself; a real
    // window spanning an actual midnight into the next calendar date
    // needs both applicable days listed in recurringDaysOfWeek (a
    // documented limitation, not tested here).
    const lateEvening = new Date(now);
    lateEvening.setHours(23, 0, 0, 0);
    expect((await getActiveRules(lateEvening)).some((r) => r.id === rule.id)).toBe(true);

    const earlyMorning = new Date(now);
    earlyMorning.setHours(1, 0, 0, 0);
    expect((await getActiveRules(earlyMorning)).some((r) => r.id === rule.id)).toBe(true);

    const midday = new Date(now);
    midday.setHours(12, 0, 0, 0);
    expect((await getActiveRules(midday)).some((r) => r.id === rule.id)).toBe(false);

    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });

  it("a DATE_RANGE rule is active only within its range", async () => {
    const now = new Date();
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Weekend Special",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "DATE_RANGE",
        rangeStart: new Date(now.getTime() - 60_000),
        rangeEnd: new Date(now.getTime() + 60_000),
        discountType: "PERCENT_OFF",
        discountValue: "20",
      },
    });

    expect((await getActiveRules(now)).some((r) => r.id === rule.id)).toBe(true);
    expect((await getActiveRules(new Date(now.getTime() + 120_000))).some((r) => r.id === rule.id)).toBe(false);
    expect((await getActiveRules(new Date(now.getTime() - 120_000))).some((r) => r.id === rule.id)).toBe(false);

    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });

  it("a MANUAL rule is active only once activated, and stops after its expiry", async () => {
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Kick the Keg",
        scopeType: "TAP",
        tapId,
        scheduleType: "MANUAL",
        discountType: "FLAT_PRICE",
        discountValue: "4.00",
      },
    });

    expect((await getActiveRules()).some((r) => r.id === rule.id)).toBe(false);

    const activated = await prisma.pricingRule.update({ where: { id: rule.id }, data: { manualActivatedAt: new Date() } });
    expect((await getActiveRules()).some((r) => r.id === activated.id)).toBe(true);

    const now = new Date();
    await prisma.pricingRule.update({ where: { id: rule.id }, data: { manualExpiresAt: new Date(now.getTime() - 1000) } });
    expect((await getActiveRules(now)).some((r) => r.id === rule.id)).toBe(false);

    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });

  it("an inactive (paused) rule never applies regardless of schedule", async () => {
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Paused",
        active: false,
        scopeType: "TAP",
        tapId,
        scheduleType: "MANUAL",
        manualActivatedAt: new Date(),
        discountType: "FLAT_PRICE",
        discountValue: "4.00",
      },
    });
    expect((await getActiveRules()).some((r) => r.id === rule.id)).toBe(false);
    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });
});

describe("catalog endpoints reflect an active rule live", () => {
  it("GET /api/items shows the discounted price and originalPrice/ruleName", async () => {
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Kick the Keg: Test Beer",
        scopeType: "VARIANT",
        variantId: pintVariantId,
        scheduleType: "MANUAL",
        manualActivatedAt: new Date(),
        discountType: "FLAT_PRICE",
        discountValue: "4.00",
      },
    });

    const res = await request(app).get("/api/items").expect(200);
    const item = res.body.find((i: { id: string }) => i.id === draftItemId);
    const variant = item.variants.find((v: { id: string }) => v.id === pintVariantId);
    expect(variant.price).toBe(4);
    expect(variant.originalPrice).toBe(10);
    expect(variant.ruleName).toBe("Kick the Keg: Test Beer");

    const tapsRes = await request(app).get("/api/taps").expect(200);
    const tap = tapsRes.body.find((t: { id: string }) => t.id === tapId);
    expect(tap.discounted).toBe(true);

    await prisma.pricingRule.delete({ where: { id: rule.id } });

    const afterRes = await request(app).get("/api/taps").expect(200);
    expect(afterRes.body.find((t: { id: string }) => t.id === tapId).discounted).toBe(false);
  });

  it("GET /api/guest/menu shows the same discounted price and tap badge", async () => {
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Guest Discount",
        scopeType: "TAP",
        tapId,
        scheduleType: "MANUAL",
        manualActivatedAt: new Date(),
        discountType: "PERCENT_OFF",
        discountValue: "50",
      },
    });

    const res = await request(app).get("/api/guest/menu").expect(200);
    const tap = res.body.taps.find((t: { id: string }) => t.id === tapId);
    expect(tap.discounted).toBe(true);
    const item = res.body.items.find((i: { id: string }) => i.id === draftItemId);
    const variant = item.variants.find((v: { id: string }) => v.id === pintVariantId);
    expect(variant.price).toBe(5);
    expect(variant.originalPrice).toBe(10);

    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });
});

describe("addOrderItemsToTab charges the resolved price, not the base price", () => {
  it("charges the discounted price while a MANUAL rule is active", async () => {
    const rule = await prisma.pricingRule.create({
      data: {
        name: "Charge Test",
        scopeType: "VARIANT",
        variantId: pintVariantId,
        scheduleType: "MANUAL",
        manualActivatedAt: new Date(),
        discountType: "FLAT_PRICE",
        discountValue: "4.00",
      },
    });

    const tabRes = await request(app).post("/api/tabs").send({ tabName: "Pricing Charge Test" }).expect(201);
    const addRes = await request(app)
      .post(`/api/tabs/${tabRes.body.id}/order-items`)
      .send({ variantIds: [pintVariantId] })
      .expect(201);
    expect(Number(addRes.body[0].price)).toBe(4);

    await prisma.pricingRule.delete({ where: { id: rule.id } });
  });

  it("charges the base price once the rule is deactivated — never a stale/trusted client price", async () => {
    const tabRes = await request(app).post("/api/tabs").send({ tabName: "Pricing Charge Test 2" }).expect(201);
    const addRes = await request(app)
      .post(`/api/tabs/${tabRes.body.id}/order-items`)
      .send({ variantIds: [pintVariantId] })
      .expect(201);
    expect(Number(addRes.body[0].price)).toBe(10);
  });
});

describe("GET /api/admin/pricing-rules", () => {
  it("lists rules with no privileged credentials — routine staff visibility, and a gated GET is impossible from a browser anyway", async () => {
    const created = await request(app)
      .post("/api/admin/pricing-rules")
      .send({
        name: "List Visibility Test",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "MANUAL",
        discountType: "PERCENT_OFF",
        discountValue: 20,
        ...creds(),
      })
      .expect(201);

    const res = await request(app).get("/api/admin/pricing-rules").expect(200);
    expect(res.body.some((r: { id: string }) => r.id === created.body.id)).toBe(true);

    await request(app).delete(`/api/admin/pricing-rules/${created.body.id}`).send(creds()).expect(204);
  });

  it("is still gated to the staff network", async () => {
    await request(app).get("/api/admin/pricing-rules").set("X-Forwarded-For", "8.8.8.8").expect(403);
  });
});

describe("POST/PATCH/DELETE /api/admin/pricing-rules", () => {
  it("creates, updates, and deletes a rule, all requiring MANAGE_ADMIN_SETTINGS", async () => {
    const createRes = await request(app)
      .post("/api/admin/pricing-rules")
      .send({
        name: "CRUD Test",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "RECURRING",
        recurringDaysOfWeek: [1, 2, 3, 4, 5],
        recurringStartTime: "16:00",
        recurringEndTime: "18:00",
        discountType: "PERCENT_OFF",
        discountValue: 20,
        ...creds(),
      })
      .expect(201);
    expect(createRes.body.name).toBe("CRUD Test");

    const listRes = await request(app).get("/api/admin/pricing-rules").expect(200);
    expect(listRes.body.some((r: { id: string }) => r.id === createRes.body.id)).toBe(true);

    const updateRes = await request(app)
      .patch(`/api/admin/pricing-rules/${createRes.body.id}`)
      .send({ ...createRes.body, discountValue: 30, ...creds() })
      .expect(200);
    expect(Number(updateRes.body.discountValue)).toBe(30);

    await request(app).delete(`/api/admin/pricing-rules/${createRes.body.id}`).send(creds()).expect(204);
    const listAfter = await request(app).get("/api/admin/pricing-rules").expect(200);
    expect(listAfter.body.some((r: { id: string }) => r.id === createRes.body.id)).toBe(false);
  });

  it("rejects a scope field mismatched with scopeType", async () => {
    const res = await request(app)
      .post("/api/admin/pricing-rules")
      .send({
        name: "Bad Scope",
        scopeType: "TAP",
        categoryScope: "DRAFT", // wrong field for TAP scope
        scheduleType: "MANUAL",
        discountType: "PERCENT_OFF",
        discountValue: 20,
        ...creds(),
      })
      .expect(400);
    expect(res.body.error).toMatch(/does not match/);
  });

  it("rejects a write without MANAGE_ADMIN_SETTINGS", async () => {
    await request(app)
      .post("/api/admin/pricing-rules")
      .send({
        name: "Should Fail",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "MANUAL",
        discountType: "PERCENT_OFF",
        discountValue: 20,
        staffUsername: unprivilegedUsername,
        staffPassword,
      })
      .expect(403);
  });

  it("is gated to the staff network", async () => {
    await request(app)
      .post("/api/admin/pricing-rules")
      .set("X-Forwarded-For", "8.8.8.8")
      .send({
        name: "Should Fail",
        scopeType: "CATEGORY",
        categoryScope: "DRAFT",
        scheduleType: "MANUAL",
        discountType: "PERCENT_OFF",
        discountValue: 20,
        ...creds(),
      })
      .expect(403);
  });

  it("activates and deactivates a MANUAL rule ('kick the keg' toggle), and rejects activating a non-MANUAL rule", async () => {
    const manualRule = await request(app)
      .post("/api/admin/pricing-rules")
      .send({
        name: "Toggle Test",
        scopeType: "TAP",
        tapId,
        scheduleType: "MANUAL",
        discountType: "FLAT_PRICE",
        discountValue: 4,
        ...creds(),
      })
      .expect(201);
    expect(manualRule.body.manualActivatedAt).toBeNull();

    const activated = await request(app)
      .post(`/api/admin/pricing-rules/${manualRule.body.id}/activate`)
      .send(creds())
      .expect(200);
    expect(activated.body.manualActivatedAt).not.toBeNull();

    const deactivated = await request(app)
      .post(`/api/admin/pricing-rules/${manualRule.body.id}/deactivate`)
      .send(creds())
      .expect(200);
    expect(deactivated.body.manualActivatedAt).toBeNull();

    const recurringRule = await request(app)
      .post("/api/admin/pricing-rules")
      .send({
        name: "Not Manual",
        scopeType: "TAP",
        tapId,
        scheduleType: "RECURRING",
        recurringDaysOfWeek: [1],
        recurringStartTime: "16:00",
        recurringEndTime: "18:00",
        discountType: "FLAT_PRICE",
        discountValue: 4,
        ...creds(),
      })
      .expect(201);
    await request(app).post(`/api/admin/pricing-rules/${recurringRule.body.id}/activate`).send(creds()).expect(409);

    await request(app).delete(`/api/admin/pricing-rules/${manualRule.body.id}`).send(creds());
    await request(app).delete(`/api/admin/pricing-rules/${recurringRule.body.id}`).send(creds());
  });
});
