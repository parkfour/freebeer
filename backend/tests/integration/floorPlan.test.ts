// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "floor-plan-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

function creds() {
  return { staffUsername: managerUsername, staffPassword };
}

function randomTableNumber(): number {
  return 910000 + Math.floor(Math.random() * 90000);
}

function randomSeatNumber(): number {
  return 920000 + Math.floor(Math.random() * 90000);
}

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Floor Plan Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  managerUsername = `floor-plan-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });
  unprivilegedUsername = `floor-plan-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/admin/seats", () => {
  it("creates a seat, optionally placed on the map in one call", async () => {
    const seatNumber = randomSeatNumber();
    const res = await request(app)
      .post("/api/admin/seats")
      .send({ seatNumber, posRow: 2, posCol: 5, ...creds() })
      .expect(201);
    expect(res.body).toMatchObject({ seatNumber, posRow: 2, posCol: 5 });
  });

  it("is idempotent on seatNumber (get-or-create)", async () => {
    const seatNumber = randomSeatNumber();
    const first = await request(app).post("/api/admin/seats").send({ seatNumber, ...creds() }).expect(201);
    const second = await request(app).post("/api/admin/seats").send({ seatNumber, ...creds() }).expect(200);
    expect(second.body.id).toBe(first.body.id);
  });

  it("rejects a half-provided position (only one of posRow/posCol)", async () => {
    await request(app)
      .post("/api/admin/seats")
      .send({ seatNumber: randomSeatNumber(), posRow: 1, ...creds() })
      .expect(400);
  });

  it("is rejected without MANAGE_ADMIN_SETTINGS", async () => {
    await request(app)
      .post("/api/admin/seats")
      .send({ seatNumber: randomSeatNumber(), staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("is rejected from outside the staff network", async () => {
    await request(app)
      .post("/api/admin/seats")
      .set("X-Forwarded-For", "8.8.8.8")
      .send({ seatNumber: randomSeatNumber(), ...creds() })
      .expect(403);
  });
});

describe("PATCH /api/admin/seats/:id/position", () => {
  it("moves a seat, then unplaces it with null/null", async () => {
    const seat = await prisma.seat.create({ data: { seatNumber: randomSeatNumber() } });

    const moved = await request(app)
      .patch(`/api/admin/seats/${seat.id}/position`)
      .send({ posRow: 3, posCol: 1, ...creds() })
      .expect(200);
    expect(moved.body).toMatchObject({ posRow: 3, posCol: 1 });

    const unplaced = await request(app)
      .patch(`/api/admin/seats/${seat.id}/position`)
      .send({ posRow: null, posCol: null, ...creds() })
      .expect(200);
    expect(unplaced.body).toMatchObject({ posRow: null, posCol: null });
  });

  it("404s for an unknown seat id", async () => {
    await request(app)
      .patch(`/api/admin/seats/${randomUUID()}/position`)
      .send({ posRow: 0, posCol: 0, ...creds() })
      .expect(404);
  });
});

describe("DELETE /api/admin/seats/:id", () => {
  it("removes the seat entirely", async () => {
    const seat = await prisma.seat.create({ data: { seatNumber: randomSeatNumber(), posRow: 0, posCol: 0 } });
    await request(app).delete(`/api/admin/seats/${seat.id}`).send(creds()).expect(204);
    await expect(prisma.seat.findUnique({ where: { id: seat.id } })).resolves.toBeNull();
  });

  it("404s for an unknown seat id", async () => {
    await request(app).delete(`/api/admin/seats/${randomUUID()}`).send(creds()).expect(404);
  });
});

describe("PATCH /api/admin/tables/:id/position", () => {
  it("places a table, then unplaces it", async () => {
    const table = await prisma.table.create({
      data: { tableNumber: randomTableNumber(), qrToken: randomBytes(24).toString("base64url") },
    });

    const placed = await request(app)
      .patch(`/api/admin/tables/${table.id}/position`)
      .send({ posRow: 4, posCol: 2, ...creds() })
      .expect(200);
    expect(placed.body).toMatchObject({ posRow: 4, posCol: 2 });

    const unplaced = await request(app)
      .patch(`/api/admin/tables/${table.id}/position`)
      .send({ posRow: null, posCol: null, ...creds() })
      .expect(200);
    expect(unplaced.body).toMatchObject({ posRow: null, posCol: null });
  });

  it("rejects a negative coordinate", async () => {
    const table = await prisma.table.create({
      data: { tableNumber: randomTableNumber(), qrToken: randomBytes(24).toString("base64url") },
    });
    await request(app)
      .patch(`/api/admin/tables/${table.id}/position`)
      .send({ posRow: -1, posCol: 0, ...creds() })
      .expect(400);
  });
});

describe("GET /api/seats", () => {
  it("lists seats without requiring any privilege (routine staff work)", async () => {
    const seatNumber = randomSeatNumber();
    await prisma.seat.create({ data: { seatNumber, posRow: 1, posCol: 1 } });

    const res = await request(app).get("/api/seats").expect(200);
    const row = res.body.find((s: { seatNumber: number }) => s.seatNumber === seatNumber);
    expect(row).toBeDefined();
    expect(Object.keys(row).sort()).toEqual(["id", "posCol", "posRow", "seatNumber"]);
  });

  it("is gated to the staff network, same as every other staff route", async () => {
    await request(app).get("/api/seats").set("X-Forwarded-For", "8.8.8.8").expect(403);
  });
});

describe("POST /api/tabs with seatNumber", () => {
  it("opens a tab linked to a seat", async () => {
    const seatNumber = randomSeatNumber();
    const res = await request(app)
      .post("/api/tabs")
      .send({ tabName: `Bar ${seatNumber}`, seatNumber })
      .expect(201);
    expect(res.body.seatNumber).toBe(seatNumber);
  });

  it("rejects a second open tab at an already-occupied seat", async () => {
    const seatNumber = randomSeatNumber();
    await request(app).post("/api/tabs").send({ tabName: `Bar ${seatNumber}`, seatNumber }).expect(201);

    const res = await request(app)
      .post("/api/tabs")
      .send({ tabName: `Bar ${seatNumber} again`, seatNumber })
      .expect(409);
    expect(res.body.error).toMatch(/already has an open tab/);
  });

  it("still works with no seatNumber and no tableNumber (bare walk-up tab)", async () => {
    const res = await request(app).post("/api/tabs").send({ tabName: `Walk-up ${randomUUID()}` }).expect(201);
    expect(res.body.seatNumber).toBeNull();
    expect(res.body.tableNumber).toBeNull();
  });
});
