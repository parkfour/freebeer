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

const staffPassword = "feature-flags-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

beforeAll(async () => {
  // Real, persistent singleton row (fixed id "global") — reset so this
  // file's "defaults" assertions are deterministic regardless of what a
  // prior run of any other file (or this one) left behind.
  await prisma.venueFeatureFlags.deleteMany();

  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Feature Flags Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

  managerUsername = `flags-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });

  unprivilegedUsername = `flags-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.venueFeatureFlags.upsert({ where: { id: "global" }, update: {}, create: { id: "global" } });
  await prisma.$disconnect();
});

describe("GET /api/admin/feature-flags", () => {
  it("lazily creates and returns the all-enabled default row, reachable with no credentials at all", async () => {
    const res = await request(app).get("/api/admin/feature-flags").expect(200);
    expect(res.body.tableServiceEnabled).toBe(true);
    expect(res.body.floorPlanEnabled).toBe(false); // a fresh install starts with "just tabs"
    expect(res.body.atTableOrderingEnabled).toBe(true);
    expect(res.body.kitchenEnabled).toBe(true);
    expect(res.body.kitchenTicketMode).toBe("TABLET");
    expect(res.body.kitchenPrinterIp).toBeNull();
    expect(res.body.tabOpenPolicy).toBe("NAME_ONLY");
    expect(Number(res.body.tabOpenPreauthAmount)).toBe(50);
    expect(res.body.kioskCheckoutEnabled).toBe(true);
    expect(res.body.tipTierLowPercent).toBe(18);
    expect(res.body.tipTierMediumPercent).toBe(20);
    expect(res.body.tipTierHighPercent).toBe(25);
    expect(res.body.signatureRetentionDays).toBe(90);
  });

  it("is reachable even from outside the staff network — a guest's own phone needs it", async () => {
    await request(app).get("/api/admin/feature-flags").set("X-Forwarded-For", "8.8.8.8").expect(200);
  });
});

describe("PATCH /api/admin/feature-flags", () => {
  it("updates a flag and requires MANAGE_ADMIN_SETTINGS credentials", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ tableServiceEnabled: false, staffUsername: managerUsername, staffPassword })
      .expect(200);
    expect(res.body.tableServiceEnabled).toBe(false);
    expect(res.body.atTableOrderingEnabled).toBe(true); // untouched fields unchanged

    await request(app)
      .patch("/api/admin/feature-flags")
      .send({ tableServiceEnabled: true, staffUsername: managerUsername, staffPassword })
      .expect(200);
  });

  it("rejects without MANAGE_ADMIN_SETTINGS", async () => {
    await request(app)
      .patch("/api/admin/feature-flags")
      .send({ kitchenEnabled: false, staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("rejects with no staff credentials at all", async () => {
    await request(app).patch("/api/admin/feature-flags").send({ kitchenEnabled: false }).expect(401);
  });

  it("is gated to the staff network, same as every other privileged route", async () => {
    await request(app)
      .patch("/api/admin/feature-flags")
      .set("X-Forwarded-For", "8.8.8.8")
      .send({ kitchenEnabled: false, staffUsername: managerUsername, staffPassword })
      .expect(403);
  });

  it("rejects an unknown kitchenTicketMode", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ kitchenTicketMode: "CARRIER_PIGEON", staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/Unknown kitchenTicketMode/);
  });

  it("updates tabOpenPolicy and tabOpenPreauthAmount", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ tabOpenPolicy: "CARD_PREAUTH", tabOpenPreauthAmount: 75, staffUsername: managerUsername, staffPassword })
      .expect(200);
    expect(res.body.tabOpenPolicy).toBe("CARD_PREAUTH");
    expect(Number(res.body.tabOpenPreauthAmount)).toBe(75);

    await request(app)
      .patch("/api/admin/feature-flags")
      .send({ tabOpenPolicy: "NAME_ONLY", tabOpenPreauthAmount: 50, staffUsername: managerUsername, staffPassword })
      .expect(200);
  });

  it("rejects an unknown tabOpenPolicy", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ tabOpenPolicy: "HANDSHAKE_DEAL", staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/Unknown tabOpenPolicy/);
  });

  it("rejects a non-positive tabOpenPreauthAmount", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ tabOpenPreauthAmount: 0, staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/tabOpenPreauthAmount/);
  });

  it("updates the checkout kiosk flags: enabled toggle, tip tiers, signature retention", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({
        kioskCheckoutEnabled: false,
        tipTierLowPercent: 15,
        tipTierMediumPercent: 18,
        tipTierHighPercent: 22,
        signatureRetentionDays: 30,
        staffUsername: managerUsername,
        staffPassword,
      })
      .expect(200);
    expect(res.body.kioskCheckoutEnabled).toBe(false);
    expect(res.body.tipTierLowPercent).toBe(15);
    expect(res.body.tipTierMediumPercent).toBe(18);
    expect(res.body.tipTierHighPercent).toBe(22);
    expect(res.body.signatureRetentionDays).toBe(30);

    await request(app)
      .patch("/api/admin/feature-flags")
      .send({ kioskCheckoutEnabled: true, tipTierLowPercent: 18, tipTierMediumPercent: 20, tipTierHighPercent: 25, signatureRetentionDays: 90, staffUsername: managerUsername, staffPassword })
      .expect(200);
  });

  it("rejects a tip tier percent outside 1-100", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ tipTierHighPercent: 150, staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/tipTierHighPercent/);
  });

  it("rejects a non-positive signatureRetentionDays", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ signatureRetentionDays: 0, staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/signatureRetentionDays/);
  });

  it("updates the bottle deposit toggle and amount, defaulting off", async () => {
    const defaults = await request(app).get("/api/admin/feature-flags").expect(200);
    expect(defaults.body.bottleDepositEnabled).toBe(false);
    expect(Number(defaults.body.bottleDepositAmount)).toBeCloseTo(0.1, 5);

    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ bottleDepositEnabled: true, bottleDepositAmount: 0.05, staffUsername: managerUsername, staffPassword })
      .expect(200);
    expect(res.body.bottleDepositEnabled).toBe(true);
    expect(Number(res.body.bottleDepositAmount)).toBeCloseTo(0.05, 5);

    await request(app)
      .patch("/api/admin/feature-flags")
      .send({ bottleDepositEnabled: false, bottleDepositAmount: 0.1, staffUsername: managerUsername, staffPassword })
      .expect(200);
  });

  it("rejects a non-positive bottleDepositAmount", async () => {
    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ bottleDepositAmount: 0, staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/bottleDepositAmount/);
  });

  it("accepts a kitchenPrinterIp and clears it back to null with an empty string", async () => {
    const set = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ kitchenPrinterIp: "192.168.1.50", staffUsername: managerUsername, staffPassword })
      .expect(200);
    expect(set.body.kitchenPrinterIp).toBe("192.168.1.50");

    const cleared = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ kitchenPrinterIp: "", staffUsername: managerUsername, staffPassword })
      .expect(200);
    expect(cleared.body.kitchenPrinterIp).toBeNull();
  });
});

describe("POST /api/admin/verify-staff-credentials", () => {
  it("succeeds with valid MANAGE_ADMIN_SETTINGS credentials, no side effect beyond the real check", async () => {
    await request(app)
      .post("/api/admin/verify-staff-credentials")
      .send({ staffUsername: managerUsername, staffPassword })
      .expect(204);
  });

  it("rejects without MANAGE_ADMIN_SETTINGS", async () => {
    await request(app)
      .post("/api/admin/verify-staff-credentials")
      .send({ staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("rejects with no staff credentials at all", async () => {
    await request(app).post("/api/admin/verify-staff-credentials").send({}).expect(401);
  });

  it("is gated to the staff network", async () => {
    await request(app)
      .post("/api/admin/verify-staff-credentials")
      .set("X-Forwarded-For", "8.8.8.8")
      .send({ staffUsername: managerUsername, staffPassword })
      .expect(403);
  });
});

describe("switching the floor plan on", () => {
  // fileParallelism is off, so wiping the (shared) floor plan here can't race another file.
  beforeAll(async () => {
    await prisma.seat.deleteMany();
    await prisma.table.deleteMany();
  });
  afterAll(async () => {
    await prisma.seat.deleteMany();
    await prisma.table.deleteMany();
    await prisma.venueFeatureFlags.update({ where: { id: "global" }, data: { floorPlanEnabled: false } });
  });

  it("lays out 4 bar seats and 4 tables when nothing is placed, keeping an unplaced table's QR token", async () => {
    const existing = await prisma.table.create({ data: { tableNumber: 3, qrToken: `kept-${randomUUID()}` } });

    const res = await request(app)
      .patch("/api/admin/feature-flags")
      .send({ floorPlanEnabled: true, staffUsername: managerUsername, staffPassword })
      .expect(200);
    expect(res.body.floorPlanEnabled).toBe(true);

    const seats = await prisma.seat.findMany({ orderBy: { seatNumber: "asc" } });
    expect(seats.map((s) => [s.seatNumber, s.posRow, s.posCol])).toEqual([
      [1, 0, 0],
      [2, 0, 1],
      [3, 0, 2],
      [4, 0, 3],
    ]);
    const tables = await prisma.table.findMany({ orderBy: { tableNumber: "asc" } });
    expect(tables.map((t) => [t.tableNumber, t.posRow, t.posCol])).toEqual([
      [1, 2, 0],
      [2, 2, 2],
      [3, 4, 0],
      [4, 4, 2],
    ]);
    expect(tables.find((t) => t.tableNumber === 3)!.qrToken).toBe(existing.qrToken);
  });

  it("leaves an already-placed floor plan alone", async () => {
    await prisma.seat.update({ where: { seatNumber: 1 }, data: { posRow: 5, posCol: 5 } });
    await prisma.seat.delete({ where: { seatNumber: 2 } });

    await request(app)
      .patch("/api/admin/feature-flags")
      .send({ floorPlanEnabled: true, staffUsername: managerUsername, staffPassword })
      .expect(200);

    expect(await prisma.seat.findUnique({ where: { seatNumber: 2 } })).toBeNull();
    expect(await prisma.seat.findUnique({ where: { seatNumber: 1 } })).toMatchObject({ posRow: 5, posCol: 5 });
  });
});
