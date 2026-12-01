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

const staffPassword = "manage-tables-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

let tableNumberCounter = 700000 + Math.floor(Math.random() * 200000);
function nextTableNumber(): number {
  return tableNumberCounter++;
}

async function creds() {
  return { staffUsername: managerUsername, staffPassword };
}

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Tables Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

  managerUsername = `tables-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });

  unprivilegedUsername = `tables-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("table QR-token administration routes", () => {
  it("rejects with 401 when no staff credentials are provided", async () => {
    await request(app).get("/api/admin/tables").expect(401);
    await request(app).post("/api/admin/tables").send({ tableNumber: nextTableNumber() }).expect(401);
  });

  it("rejects with 403 when credentials are valid but lack MANAGE_ADMIN_SETTINGS", async () => {
    const res = await request(app)
      .post("/api/admin/tables")
      .send({ staffUsername: unprivilegedUsername, staffPassword, tableNumber: nextTableNumber() })
      .expect(403);
    expect(res.body.error).toMatch(/MANAGE_ADMIN_SETTINGS/);
  });

  it("creates a table with a random, unguessable qrToken", async () => {
    const tableNumber = nextTableNumber();
    const res = await request(app)
      .post("/api/admin/tables")
      .send({ ...(await creds()), tableNumber })
      .expect(201);

    expect(res.body.tableNumber).toBe(tableNumber);
    expect(typeof res.body.qrToken).toBe("string");
    expect(res.body.qrToken.length).toBeGreaterThanOrEqual(24); // 24 random bytes, base64url-encoded
    expect(res.body.qrToken).not.toMatch(/^\d+$/); // not just the table number in disguise
  });

  it("is idempotent: re-creating the same tableNumber returns the existing table unchanged, not a new token", async () => {
    const tableNumber = nextTableNumber();
    const first = await request(app)
      .post("/api/admin/tables")
      .send({ ...(await creds()), tableNumber })
      .expect(201);
    const second = await request(app)
      .post("/api/admin/tables")
      .send({ ...(await creds()), tableNumber })
      .expect(200);

    expect(second.body.id).toBe(first.body.id);
    expect(second.body.qrToken).toBe(first.body.qrToken);
  });

  it("rejects a non-positive-integer tableNumber", async () => {
    await request(app).post("/api/admin/tables").send({ ...(await creds()), tableNumber: 0 }).expect(400);
    await request(app).post("/api/admin/tables").send({ ...(await creds()), tableNumber: 1.5 }).expect(400);
    await request(app).post("/api/admin/tables").send({ ...(await creds()) }).expect(400);
  });

  it("lists tables", async () => {
    const tableNumber = nextTableNumber();
    const created = await request(app)
      .post("/api/admin/tables")
      .send({ ...(await creds()), tableNumber })
      .expect(201);

    const res = await request(app).get("/api/admin/tables").send(await creds()).expect(200);
    expect(res.body.some((t: any) => t.id === created.body.id)).toBe(true);
  });

  describe("POST /api/admin/tables/:id/regenerate-token", () => {
    it("issues a new token, invalidating the old one", async () => {
      const tableNumber = nextTableNumber();
      const created = await request(app)
        .post("/api/admin/tables")
        .send({ ...(await creds()), tableNumber })
        .expect(201);

      const regenerated = await request(app)
        .post(`/api/admin/tables/${created.body.id}/regenerate-token`)
        .send(await creds())
        .expect(200);

      expect(regenerated.body.qrToken).not.toBe(created.body.qrToken);
      expect(regenerated.body.tableNumber).toBe(tableNumber);

      // The old token no longer resolves to anything on the guest side.
      await request(app).get(`/api/guest/tables/${created.body.qrToken}/tab`).expect(404);
      // The new one does.
      await request(app).get(`/api/guest/tables/${regenerated.body.qrToken}/tab`).expect(200);
    });

    it("returns 404 for an unknown table id", async () => {
      await request(app)
        .post("/api/admin/tables/00000000-0000-0000-0000-000000000000/regenerate-token")
        .send(await creds())
        .expect(404);
    });
  });
});

describe("POST /api/admin/tables/qr-codes", () => {
  it("makes sure tables 1..N exist and returns each with its token, keeping existing tokens", async () => {
    const first = await request(app).post("/api/admin/tables/qr-codes").send({ ...(await creds()), tableCount: 3 }).expect(200);
    expect(first.body.map((t: { tableNumber: number }) => t.tableNumber)).toEqual([1, 2, 3]);
    expect(first.body.every((t: { qrToken: string }) => t.qrToken.length > 20)).toBe(true);

    // Printing again must not invalidate stickers already on the tables.
    const again = await request(app).post("/api/admin/tables/qr-codes").send({ ...(await creds()), tableCount: 2 }).expect(200);
    const tokenOf = (body: { tableNumber: number; qrToken: string }[], n: number) => body.find((t) => t.tableNumber === n)!.qrToken;
    expect(tokenOf(again.body, 1)).toBe(tokenOf(first.body, 1));
  });

  it("needs MANAGE_ADMIN_SETTINGS and a sensible count", async () => {
    await request(app).post("/api/admin/tables/qr-codes").send({ tableCount: 3 }).expect(401);
    await request(app)
      .post("/api/admin/tables/qr-codes")
      .send({ tableCount: 3, staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
    for (const tableCount of [0, 201, 2.5, "10"]) {
      await request(app).post("/api/admin/tables/qr-codes").send({ ...(await creds()), tableCount }).expect(400);
    }
  });
});
