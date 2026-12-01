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

const staffPassword = "cash-drawer-session-test-password";
let managerUsername: string;
let unprivilegedUsername: string;
let pintVariantId: string;

beforeAll(async () => {
  // Self-heal a leftover OPEN session from a previous failed run — see
  // the identical comment in adminReports.test.ts. This shared till is a
  // real persistent singleton row in the test database.
  await prisma.cashDrawerSession.updateMany({ where: { status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });

  // Fixture for the AWAITING_TIP settlement-gate test below.
  const tapNumber = 795000 + Math.floor(Math.random() * 200000);
  const tap = await prisma.tap.create({
    data: { tapNumber, beerName: "Cash Drawer Test Beer", style: "Test Style", abv: 5.5, kegCapacityOz: 1984, remainingOz: 1984, active: true },
  });
  const item = await prisma.item.create({ data: { name: "Cash Drawer Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  const pint = await prisma.itemVariant.create({
    data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
  });
  pintVariantId = pint.id;

  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_CASH_DRAWER },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_CASH_DRAWER, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Cash Drawer Session Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

  managerUsername = `session-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });

  unprivilegedUsername = `session-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

// Every test in this file shares the one venue-wide till, so each test
// closes whatever it opened before finishing — otherwise "already open"
// failures would cascade across the whole file (and across other test
// files run in the same process, since there's exactly one CashDrawerSession
// row that can be OPEN at a time).
async function openAndCleanup(startingFloat = 100) {
  const res = await request(app).post("/api/cash-drawer/sessions").send({ startingFloat }).expect(201);
  return res.body as { id: string };
}

describe("cash drawer sessions", () => {
  it("has no open session before anything opens one", async () => {
    const res = await request(app).get("/api/cash-drawer/sessions/current").expect(200);
    expect(res.body).toBeNull();
  });

  it("opens a till with a starting float, self-reported staffName, no privilege required", async () => {
    const res = await request(app)
      .post("/api/cash-drawer/sessions")
      .send({ startingFloat: 150, staffName: "Alex" })
      .expect(201);

    expect(res.body.status).toBe("OPEN");
    expect(Number(res.body.startingFloat)).toBe(150);
    expect(res.body.staffName).toBe("Alex");

    const current = await request(app).get("/api/cash-drawer/sessions/current").expect(200);
    expect(current.body.id).toBe(res.body.id);

    await request(app).patch(`/api/cash-drawer/sessions/${res.body.id}/close`).send({ countedAmount: 150 }).expect(200);
  });

  it("rejects opening a second till while one is already open", async () => {
    const session = await openAndCleanup();
    await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 50 }).expect(409);
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 100 }).expect(200);
  });

  it("enforces at most one OPEN session even under a genuine race (DB-level, not just the up-front check)", async () => {
    // Two concurrent opens can both pass openSession()'s up-front
    // getCurrentSession() check before either has written its row — this
    // exercises that real race, not just the sequential case above. The
    // partial unique index (cash_drawer_sessions_one_open_idx) is what
    // actually decides the loser here; a pre-check-only implementation
    // would let both through.
    const [a, b] = await Promise.all([
      request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 10 }),
      request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 20 }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);

    const openRows = await prisma.cashDrawerSession.findMany({ where: { status: "OPEN" } });
    expect(openRows).toHaveLength(1);

    await request(app).patch(`/api/cash-drawer/sessions/${openRows[0].id}/close`).send({ countedAmount: Number(openRows[0].startingFloat) }).expect(200);
  });

  it("closing computes expectedAmount and overShort from drops/paid-ins recorded against the session", async () => {
    const session = await openAndCleanup(100);

    await request(app).post(`/api/cash-drawer/sessions/${session.id}/paid-in`).send({ amount: 20, note: "change top-up" }).expect(201);
    await request(app).post(`/api/cash-drawer/sessions/${session.id}/drops`).send({ amount: 30, note: "safe drop" }).expect(201);

    // expected = 100 (float) + 20 (paid-in) - 30 (drop) = 90
    const closed = await request(app)
      .patch(`/api/cash-drawer/sessions/${session.id}/close`)
      .send({ countedAmount: 85, staffName: "Jordan" })
      .expect(200);

    expect(Number(closed.body.expectedAmount)).toBe(90);
    expect(Number(closed.body.countedAmount)).toBe(85);
    expect(Number(closed.body.overShort)).toBe(-5);
    expect(closed.body.closedByName).toBe("Jordan");
    expect(closed.body.status).toBe("CLOSED");
  });

  it("rejects closing an already-closed session", async () => {
    const session = await openAndCleanup(50);
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 50 }).expect(200);
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 50 }).expect(409);
  });

  it("closing the till is not blocked by a dual-receipt tab still awaiting a written-in tip — that's a standalone worklist, not a till gate", async () => {
    const session = await openAndCleanup();

    const tabRes = await request(app).post("/api/tabs").send({ tabName: "Awaiting Tip Test Tab" }).expect(201);
    const tabId = tabRes.body.id as string;
    await request(app).post(`/api/tabs/${tabId}/order-items`).send({ variantIds: [pintVariantId] }).expect(201);
    await request(app).post(`/api/tabs/${tabId}/preauth`).set("Idempotency-Key", randomUUID()).send({ amount: 7.56 }).expect(200);
    await request(app).post(`/api/tabs/${tabId}/dual-receipt-checkout`).send({}).expect(200);

    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 100 }).expect(200);

    // The tab itself is untouched by closing the till — still AWAITING_TIP.
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
    expect(tab.status).toBe("AWAITING_TIP");

    await request(app)
      .post(`/api/tabs/${tabId}/settle-written-tip`)
      .set("Idempotency-Key", randomUUID())
      .send({ tipAmount: 1.5 })
      .expect(200);
  });

  it("rejects drops/paid-ins against a session that isn't open", async () => {
    const session = await openAndCleanup(50);
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 50 }).expect(200);

    await request(app).post(`/api/cash-drawer/sessions/${session.id}/drops`).send({ amount: 10 }).expect(409);
  });

  describe("paid-out and no-sale (gated behind MANAGE_CASH_DRAWER)", () => {
    it("rejects a paid-out with no staff credentials", async () => {
      const session = await openAndCleanup();
      await request(app).post(`/api/cash-drawer/sessions/${session.id}/paid-out`).send({ amount: 10, note: "driver tip" }).expect(401);
      await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 100 }).expect(200);
    });

    it("rejects a paid-out from a staff member without MANAGE_CASH_DRAWER", async () => {
      const session = await openAndCleanup();
      await request(app)
        .post(`/api/cash-drawer/sessions/${session.id}/paid-out`)
        .send({ amount: 10, note: "driver tip", staffUsername: unprivilegedUsername, staffPassword })
        .expect(403);
      await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 100 }).expect(200);
    });

    it("records a paid-out from a privileged staff member and reflects it in overShort", async () => {
      const session = await openAndCleanup(100);
      await request(app)
        .post(`/api/cash-drawer/sessions/${session.id}/paid-out`)
        .send({ amount: 15, note: "driver tip", staffUsername: managerUsername, staffPassword })
        .expect(201);

      const closed = await request(app)
        .patch(`/api/cash-drawer/sessions/${session.id}/close`)
        .send({ countedAmount: 85 })
        .expect(200);
      expect(Number(closed.body.expectedAmount)).toBe(85); // 100 - 15
      expect(Number(closed.body.overShort)).toBe(0);
    });

    it("requires a note for a no-sale, and records it (never affecting expectedAmount)", async () => {
      const session = await openAndCleanup(100);
      await request(app)
        .post(`/api/cash-drawer/sessions/${session.id}/no-sale`)
        .send({ staffUsername: managerUsername, staffPassword })
        .expect(400);

      await request(app)
        .post(`/api/cash-drawer/sessions/${session.id}/no-sale`)
        .send({ note: "checking for a $50", staffUsername: managerUsername, staffPassword })
        .expect(201);

      const closed = await request(app)
        .patch(`/api/cash-drawer/sessions/${session.id}/close`)
        .send({ countedAmount: 100 })
        .expect(200);
      expect(Number(closed.body.expectedAmount)).toBe(100);
      expect(Number(closed.body.overShort)).toBe(0);
    });
  });

  it("is gated to the staff network, same as every other staff route", async () => {
    await request(app)
      .post("/api/cash-drawer/sessions")
      .set("X-Forwarded-For", "8.8.8.8")
      .send({ startingFloat: 100 })
      .expect(403);
  });
});

// Loss-prevention guards: bad amounts must never reach the ledger, and
// nothing may be recorded against a till that is unknown or already closed.
describe("cash drawer input guards", () => {
  const managerCreds = () => ({ staffUsername: managerUsername, staffPassword });

  it.each([[-1], ["100"], [null]])("refuses to open a till with startingFloat = %j", async (startingFloat) => {
    await request(app).post("/api/cash-drawer/sessions").send({ startingFloat }).expect(400);
  });

  it.each([[-1], ["50"], [undefined]])("refuses to close with countedAmount = %j", async (countedAmount) => {
    const session = await openAndCleanup(50);
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount }).expect(400);
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 50 }).expect(200);
  });

  it.each(["drops", "paid-in"])("refuses a %s with a zero, negative or non-numeric amount", async (kind) => {
    const session = await openAndCleanup(50);
    for (const amount of [0, -5, "5"]) {
      await request(app).post(`/api/cash-drawer/sessions/${session.id}/${kind}`).send({ amount }).expect(400);
    }
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 50 }).expect(200);
  });

  it("returns 404 for every action against an unknown session", async () => {
    const id = randomUUID();
    await request(app).patch(`/api/cash-drawer/sessions/${id}/close`).send({ countedAmount: 1 }).expect(404);
    await request(app).post(`/api/cash-drawer/sessions/${id}/drops`).send({ amount: 1 }).expect(404);
    await request(app).post(`/api/cash-drawer/sessions/${id}/paid-in`).send({ amount: 1 }).expect(404);
    await request(app).post(`/api/cash-drawer/sessions/${id}/paid-out`).send({ ...managerCreds(), amount: 1, note: "x" }).expect(404);
    await request(app).post(`/api/cash-drawer/sessions/${id}/no-sale`).send({ ...managerCreds(), note: "x" }).expect(404);
  });

  it("requires a note and a positive amount for a paid-out, and a note for a no-sale", async () => {
    const session = await openAndCleanup(50);
    const url = (kind: string) => `/api/cash-drawer/sessions/${session.id}/${kind}`;
    await request(app).post(url("paid-out")).send({ ...managerCreds(), amount: 5 }).expect(400);
    await request(app).post(url("paid-out")).send({ ...managerCreds(), amount: 0, note: "ice" }).expect(400);
    await request(app).post(url("no-sale")).send({ ...managerCreds() }).expect(400);
    await request(app).patch(url("close")).send({ countedAmount: 50 }).expect(200);
  });

  it("refuses a paid-out or no-sale against a closed till", async () => {
    const session = await openAndCleanup(50);
    await request(app).patch(`/api/cash-drawer/sessions/${session.id}/close`).send({ countedAmount: 50 }).expect(200);
    await request(app).post(`/api/cash-drawer/sessions/${session.id}/paid-out`).send({ ...managerCreds(), amount: 5, note: "ice" }).expect(409);
    await request(app).post(`/api/cash-drawer/sessions/${session.id}/no-sale`).send({ ...managerCreds(), note: "change" }).expect(409);
  });
});
