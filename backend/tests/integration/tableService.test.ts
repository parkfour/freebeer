// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomBytes } from "node:crypto";
import { createApp } from "../../src/app.js";

const prisma = new PrismaClient();
const app = createApp();

// Randomized, high-range table numbers so this file's fixtures never
// collide with another test file's (or a real seed's) table rows in the
// shared dev/test database — same reasoning as this suite's randomized
// tapNumber fixtures elsewhere.
function randomTableNumber(): number {
  return 900000 + Math.floor(Math.random() * 90000);
}

describe("GET /api/tables", () => {
  it("lists tables without exposing qrToken, and requires no privilege (routine staff work)", async () => {
    const tableNumber = randomTableNumber();
    await prisma.table.create({ data: { tableNumber, qrToken: randomBytes(24).toString("base64url") } });

    const res = await request(app).get("/api/tables").expect(200);

    const row = res.body.find((t: { tableNumber: number }) => t.tableNumber === tableNumber);
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty("qrToken");
    expect(Object.keys(row).sort()).toEqual(["id", "posCol", "posRow", "tableNumber"]);
  });

  it("is gated to the staff network, same as every other staff route", async () => {
    await request(app).get("/api/tables").set("X-Forwarded-For", "8.8.8.8").expect(403);
  });
});

describe("POST /api/tabs with tableNumber", () => {
  it("opens a tab linked to a table", async () => {
    const tableNumber = randomTableNumber();
    const res = await request(app).post("/api/tabs").send({ tabName: `Table ${tableNumber}`, tableNumber }).expect(201);

    expect(res.body.tableNumber).toBe(tableNumber);
    expect(res.body.status).toBe("OPEN");
    // Regression guard: found live via the table-service handheld — this
    // route used to create() with no include, leaving orderItems
    // undefined. TableGrid opens a tab and immediately hands it straight
    // to TableTabView's computeTotal(tab.orderItems), which crashed the
    // whole render the same way an un-included guest tab fetch did in an
    // earlier incident (see guestTabInclude.ts's doc comment).
    expect(Array.isArray(res.body.orderItems)).toBe(true);
    expect(res.body.orderItems).toHaveLength(0);
    expect(Array.isArray(res.body.paymentTransactions)).toBe(true);
  });

  it("rejects a second open tab for a table that already has one — staff can't collide with a guest's own QR-opened tab, or each other", async () => {
    const tableNumber = randomTableNumber();
    await request(app).post("/api/tabs").send({ tabName: "First", tableNumber }).expect(201);

    const res = await request(app).post("/api/tabs").send({ tabName: "Second", tableNumber }).expect(409);
    expect(res.body.error).toMatch(/already has an open tab/);
  });

  it("allows a new tab once the table's previous tab is no longer open", async () => {
    const tableNumber = randomTableNumber();
    const first = await request(app).post("/api/tabs").send({ tabName: "First", tableNumber }).expect(201);
    await prisma.tab.update({ where: { id: first.body.id }, data: { status: "PAID", closedAt: new Date() } });

    await request(app).post("/api/tabs").send({ tabName: "Second", tableNumber }).expect(201);
  });

  it("rejects a non-positive-integer tableNumber", async () => {
    await request(app).post("/api/tabs").send({ tabName: "Bad Table", tableNumber: -1 }).expect(400);
    await request(app).post("/api/tabs").send({ tabName: "Bad Table", tableNumber: 1.5 }).expect(400);
  });

  it("still works with no tableNumber at all (a walk-in/counter tab)", async () => {
    const res = await request(app).post("/api/tabs").send({ tabName: "Counter Tab" }).expect(201);
    expect(res.body.tableNumber).toBeNull();
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
