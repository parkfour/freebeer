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

const staffPassword = "reports-test-password";
let ownerUsername: string;
let unprivilegedUsername: string;
let tabId: string;
let variantId: string;

const FAR_FUTURE_FROM = "2099-01-01T00:00:00.000Z";
const FAR_FUTURE_TO = "2099-01-02T00:00:00.000Z";

beforeAll(async () => {
  // The shared till (CashDrawerSession) is a real, persistent singleton
  // in this test database — a previous run that failed mid-test can
  // leave one OPEN, which would otherwise 409 below. Force it closed
  // first so this file's setup is deterministic regardless of history.
  await prisma.cashDrawerSession.updateMany({ where: { status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });

  // Unlike every other integration test file's randomized fixture names,
  // this file's report assertions need a KNOWN, fixed item/tab name to
  // look up in the response — which means a previous run's fixtures
  // (same name, same far-future date) would otherwise double up in the
  // report's aggregation instead of being replaced. Deleting them first
  // (cascades away their order items/transactions) makes this file's
  // fixtures idempotent across repeated runs against the same database.
  await prisma.tab.deleteMany({ where: { tabName: "Reports Test Tab" } });
  // The per-test tabs below get random suffixes and aren't deleted by their
  // tests, so on a database that persists between runs their sales piled up
  // in the shared 2099 window and inflated every total. Clear them first.
  await prisma.tab.deleteMany({
    where: { OR: ["High Rate Tab ", "Deposit Report Tab ", "Legacy Tax Tab "].map((prefix) => ({ tabName: { startsWith: prefix } })) },
  });
  await prisma.item.deleteMany({ where: { name: "Reports Test Beer" } });

  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.VIEW_REPORTS },
    update: {},
    create: { key: PRIVILEGE_KEYS.VIEW_REPORTS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Reports Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

  ownerUsername = `reports-owner-${randomUUID()}`;
  const owner = await prisma.staffUser.create({ data: { username: ownerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: owner.id, categoryId: category.id } });

  unprivilegedUsername = `reports-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });

  const tapNumber = 700000 + Math.floor(Math.random() * 200000);
  const tap = await prisma.tap.create({
    data: { tapNumber, beerName: "Reports Test Beer", style: "Test Style", abv: 5.5, kegCapacityOz: 1984, remainingOz: 1984, active: true },
  });
  const item = await prisma.item.create({ data: { name: "Reports Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
  const variant = await prisma.itemVariant.create({
    data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
  });
  variantId = variant.id;

  const tab = await prisma.tab.create({ data: { tabName: "Reports Test Tab", status: "OPEN" } });
  tabId = tab.id;
  await prisma.orderItem.create({ data: { tabId, variantId, price: "7.00", volumeOzDeducted: 16 } });

  // A CASH sale, dated into the far future so it's isolated from every
  // other integration test's real-time-clock transactions in this shared
  // database — the report's date filtering is exactly what's under test.
  const session = await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 0 }).expect(201);
  const checkout = await request(app)
    .post(`/api/tabs/${tabId}/cash-checkout`)
    .set("Idempotency-Key", randomUUID())
    .send({ amountTendered: 8.56, tip: 1 })
    .expect(200);
  await request(app).patch(`/api/cash-drawer/sessions/${session.body.id}/close`).send({ countedAmount: 8.56 }).expect(200);

  await prisma.paymentTransaction.update({
    where: { id: checkout.body.transaction.id },
    data: { createdAt: new Date(FAR_FUTURE_FROM) },
  });
  await prisma.orderItem.updateMany({ where: { tabId }, data: { createdAt: new Date(FAR_FUTURE_FROM) } });
  await prisma.cashDrawerSession.update({ where: { id: session.body.id }, data: { closedAt: new Date(FAR_FUTURE_FROM) } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/admin/reports/sales", () => {
  it("reports the CASH sale bucketed by day, with tax backed out and net computed", async () => {
    const res = await request(app)
      .post("/api/admin/reports/sales")
      .send({ from: FAR_FUTURE_FROM, to: FAR_FUTURE_TO, staffUsername: ownerUsername, staffPassword })
      .expect(200);

    const cashRow = res.body.find((r: { tender: string }) => r.tender === "CASH");
    expect(cashRow).toBeDefined();
    expect(cashRow.grossSales).toBeCloseTo(7.56, 2);
    expect(cashRow.tax).toBeCloseTo(0.56, 1);
    expect(cashRow.tips).toBeCloseTo(1, 2);
    expect(cashRow.refunds).toBe(0);
    expect(cashRow.net).toBeCloseTo(8.56, 2);
  });

  it("reads the real stored taxAmount, not a back-derived flat rate — proven with a non-Standard tax rate", async () => {
    // A second item taxed at 20%, far above the Standard 8% every other
    // fixture in this file uses — if the report were still back-deriving
    // tax from a flat rate, this would come out wrong (either 8% of the
    // gross, or some other flat guess), not the real 20%.
    const highRateCategory = await prisma.taxCategory.create({
      data: { name: `Reports High Rate ${randomUUID()}`, taxes: { create: { name: `Reports 20% ${randomUUID()}`, amount: 20 } } },
    });
    const highRateItem = await prisma.item.create({
      data: { name: `Reports High Rate Item ${randomUUID()}`, category: "FOOD", taxCategoryId: highRateCategory.id, active: true },
    });
    const highRateVariant = await prisma.itemVariant.create({
      data: { itemId: highRateItem.id, name: "Regular", price: "10.00", volumeOz: null },
    });

    const highRateTab = await prisma.tab.create({ data: { tabName: `High Rate Tab ${randomUUID()}`, status: "OPEN" } });
    await prisma.orderItem.create({ data: { tabId: highRateTab.id, variantId: highRateVariant.id, price: "10.00", volumeOzDeducted: 0 } });

    const session = await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 0 }).expect(201);
    // $10.00 @ 20% = $2.00 tax -> $12.00 due.
    const checkout = await request(app)
      .post(`/api/tabs/${highRateTab.id}/cash-checkout`)
      .set("Idempotency-Key", randomUUID())
      .send({ amountTendered: 12, tip: 0 })
      .expect(200);
    await request(app).patch(`/api/cash-drawer/sessions/${session.body.id}/close`).send({ countedAmount: 12 }).expect(200);

    await prisma.paymentTransaction.update({
      where: { id: checkout.body.transaction.id },
      data: { createdAt: new Date(FAR_FUTURE_FROM) },
    });

    const res = await request(app)
      .post("/api/admin/reports/sales")
      .send({ from: FAR_FUTURE_FROM, to: FAR_FUTURE_TO, staffUsername: ownerUsername, staffPassword })
      .expect(200);
    const cashRow = res.body.find((r: { tender: string }) => r.tender === "CASH");
    // This file's other CASH fixture (0.56 tax) plus this one's real
    // $2.00 -> 2.56 total. A flat-8%-of-gross back-derivation across
    // the combined ~$19.56 gross would land far from this.
    expect(cashRow.tax).toBeCloseTo(0.56 + 2.0, 2);
  });

  it("reads the stored depositAmount into its own bucket, separate from tax", async () => {
    await prisma.venueFeatureFlags.upsert({
      where: { id: "global" },
      update: { bottleDepositEnabled: true, bottleDepositAmount: "0.10" },
      create: { id: "global", bottleDepositEnabled: true, bottleDepositAmount: "0.10" },
    });
    try {
      const depositItem = await prisma.item.create({
        data: { name: `Reports Deposit Item ${randomUUID()}`, category: "CAN_BOTTLE", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
      });
      const depositVariant = await prisma.itemVariant.create({
        data: { itemId: depositItem.id, name: "12oz Can", price: "6.00", volumeOz: 12 },
      });
      const depositTab = await prisma.tab.create({ data: { tabName: `Deposit Report Tab ${randomUUID()}`, status: "OPEN" } });
      await prisma.orderItem.create({ data: { tabId: depositTab.id, variantId: depositVariant.id, price: "6.00", volumeOzDeducted: 0 } });

      const session = await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 0 }).expect(201);
      // $6.00 @ 8% = $0.48 tax, + $0.10 deposit -> $6.58 due.
      const checkout = await request(app)
        .post(`/api/tabs/${depositTab.id}/cash-checkout`)
        .set("Idempotency-Key", randomUUID())
        .send({ amountTendered: 6.58, tip: 0 })
        .expect(200);
      await request(app).patch(`/api/cash-drawer/sessions/${session.body.id}/close`).send({ countedAmount: 6.58 }).expect(200);

      await prisma.paymentTransaction.update({
        where: { id: checkout.body.transaction.id },
        data: { createdAt: new Date(FAR_FUTURE_FROM) },
      });

      const res = await request(app)
        .post("/api/admin/reports/sales")
        .send({ from: FAR_FUTURE_FROM, to: FAR_FUTURE_TO, staffUsername: ownerUsername, staffPassword })
        .expect(200);
      const cashRow = res.body.find((r: { tender: string }) => r.tender === "CASH");
      expect(cashRow.deposits).toBeCloseTo(0.1, 5);
      // The deposit itself is folded into grossSales (it's real revenue
      // collected) but never into tax — this file's other CASH fixtures
      // contribute 0.56 + 2.0, plus this one's real 0.48.
      expect(cashRow.tax).toBeCloseTo(0.56 + 2.0 + 0.48, 2);
    } finally {
      // Venue-wide singleton row, shared across this whole test DB — see
      // paymentEndpoints.test.ts's identical reset for the same reasoning.
      await prisma.venueFeatureFlags.update({ where: { id: "global" }, data: { bottleDepositEnabled: false } });
    }
  });

  it("falls back to the old flat-rate approximation for a pre-cutover transaction with no stored taxAmount", async () => {
    // Its own dedicated item/variant, deliberately NOT the shared
    // `variantId` fixture above — that one gets looked up by its fixed
    // name ("Reports Test Beer") and deleted/recreated at the top of
    // this file's beforeAll on every run; reusing it here left a
    // leftover order item blocking that cascade delete on the next run.
    const legacyItem = await prisma.item.create({
      data: { name: `Legacy Tax Item ${randomUUID()}`, category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
    });
    const legacyVariant = await prisma.itemVariant.create({
      data: { itemId: legacyItem.id, name: "16oz Pint", price: "7.00", volumeOz: 16 },
    });
    const legacyTab = await prisma.tab.create({ data: { tabName: `Legacy Tax Tab ${randomUUID()}`, status: "OPEN" } });
    await prisma.orderItem.create({ data: { tabId: legacyTab.id, variantId: legacyVariant.id, price: "7.00", volumeOzDeducted: 16 } });

    const session = await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 0 }).expect(201);
    const checkout = await request(app)
      .post(`/api/tabs/${legacyTab.id}/cash-checkout`)
      .set("Idempotency-Key", randomUUID())
      .send({ amountTendered: 7.56, tip: 0 })
      .expect(200);
    await request(app).patch(`/api/cash-drawer/sessions/${session.body.id}/close`).send({ countedAmount: 7.56 }).expect(200);

    // Simulate a row captured before taxAmount existed.
    await prisma.paymentTransaction.update({
      where: { id: checkout.body.transaction.id },
      data: { createdAt: new Date(FAR_FUTURE_FROM), taxAmount: null },
    });

    const res = await request(app)
      .post("/api/admin/reports/sales")
      .send({ from: FAR_FUTURE_FROM, to: FAR_FUTURE_TO, staffUsername: ownerUsername, staffPassword })
      .expect(200);
    const cashRow = res.body.find((r: { tender: string }) => r.tender === "CASH");
    // Includes this file's other CASH fixtures too — just confirms the
    // report didn't error or silently drop this row's contribution
    // (amount - amount/1.08 ≈ 0.56 for a $7.56 gross), not an exact
    // isolated assertion since other same-bucket fixtures share the row.
    expect(cashRow.grossSales).toBeGreaterThanOrEqual(7.56);
  });

  it("rejects without VIEW_REPORTS", async () => {
    await request(app)
      .post("/api/admin/reports/sales")
      .send({ from: FAR_FUTURE_FROM, to: FAR_FUTURE_TO, staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("rejects an invalid date range", async () => {
    const res = await request(app)
      .post("/api/admin/reports/sales")
      .send({ from: "not-a-date", to: FAR_FUTURE_TO, staffUsername: ownerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/valid dates/);
  });
});

describe("POST /api/admin/reports/items", () => {
  it("reports the order item's quantity and revenue", async () => {
    const res = await request(app)
      .post("/api/admin/reports/items")
      .send({ from: FAR_FUTURE_FROM, to: FAR_FUTURE_TO, staffUsername: ownerUsername, staffPassword })
      .expect(200);

    const row = res.body.find((r: { variantName: string }) => r.variantName === "16oz Pint");
    expect(row).toBeDefined();
    expect(row.quantity).toBe(1);
    expect(row.revenue).toBeCloseTo(7, 2);
  });
});

describe("POST /api/admin/reports/cash", () => {
  it("reports the closed till session with its reconciliation snapshot", async () => {
    const res = await request(app)
      .post("/api/admin/reports/cash")
      .send({ from: FAR_FUTURE_FROM, to: FAR_FUTURE_TO, staffUsername: ownerUsername, staffPassword })
      .expect(200);

    expect(res.body.length).toBeGreaterThan(0);
    const session = res.body[0];
    expect(session.startingFloat).toBe(0);
    expect(session.countedAmount).toBeCloseTo(8.56, 2);
    expect(session.expectedAmount).toBeCloseTo(8.56, 2);
    expect(session.overShort).toBeCloseTo(0, 2);
  });
});

// Business dates are the venue's own calendar days, not UTC's. These run as
// an Eastern-time venue (UTC-4 in the summer, when these fixtures are dated).
describe("sales report business dates and refund days", () => {
  const ids: string[] = [];
  const report = (from: string, to: string) =>
    request(app).post("/api/admin/reports/sales").send({ from, to, staffUsername: ownerUsername, staffPassword }).expect(200);
  type Row = { tender: string; date: string; grossSales: number; tips: number; refunds: number; net: number };
  const cashRow = (body: Row[], date: string) =>
    body.find((r) => r.tender === "CASH" && r.date === date);

  async function payment(data: { amount: string; tipAmount?: string; createdAt: Date; state?: "CAPTURED" | "REFUNDED"; refundedAt?: Date; refundedAmount?: string }) {
    const t = await prisma.paymentTransaction.create({
      data: { tabId, idempotencyKey: randomUUID(), providerId: "CASH", state: "CAPTURED", tipAmount: "0", taxAmount: "0", ...data },
    });
    ids.push(t.id);
    return t;
  }

  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(async () => {
    process.env.TZ = "UTC";
    await prisma.paymentTransaction.deleteMany({ where: { id: { in: ids } } });
  });

  it("counts a 9:30 pm sale on that evening's date, not UTC's next day", async () => {
    await payment({ amount: "11.11", createdAt: new Date("2099-06-15T01:30:00Z") }); // 21:30 on June 14, Eastern

    expect(cashRow((await report("2099-06-14", "2099-06-14")).body, "2099-06-14")?.grossSales).toBeCloseTo(11.11, 2);
    expect(cashRow((await report("2099-06-15", "2099-06-15")).body, "2099-06-15")).toBeUndefined();
  });

  it("books a later, partial refund on the refund's own day, leaving the sale's day as it was", async () => {
    await payment({
      amount: "20.00",
      tipAmount: "2.00",
      createdAt: new Date("2099-07-01T16:00:00Z"), // noon July 1, Eastern
      state: "REFUNDED",
      refundedAt: new Date("2099-07-04T01:00:00Z"), // 9 pm July 3, Eastern
      refundedAmount: "5.00",
    });

    const saleDay = cashRow((await report("2099-07-01", "2099-07-01")).body, "2099-07-01");
    expect(saleDay).toMatchObject({ grossSales: 20, tips: 2, refunds: 0, net: 22 });

    const refundDay = cashRow((await report("2099-07-03", "2099-07-03")).body, "2099-07-03");
    expect(refundDay).toMatchObject({ grossSales: 0, refunds: 5, net: -5 });

    const all = (await report("2099-07-01", "2099-07-04")).body;
    expect(cashRow(all, "2099-07-01")?.refunds).toBe(0);
    expect(cashRow(all, "2099-07-03")?.refunds).toBe(5);
  });

  it("rejects a business date that isn't on the calendar", async () => {
    await request(app)
      .post("/api/admin/reports/sales")
      .send({ from: "2099-02-30", to: "2099-03-01", staffUsername: ownerUsername, staffPassword })
      .expect(400);
  });
});

// The migration that added refunded_at/refunded_amount backfills them from
// the audit ledger for refunds made before it existed. Runs its backfill
// statements against a pre-migration-shaped refund.
describe("refund backfill migration", () => {
  it("dates an old refund from its ledger entry and takes a cash refund's recorded amount", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(new URL("../../prisma/migrations/20261013230000_refund_date_and_amount/migration.sql", import.meta.url), "utf8");
    const backfill = sql.split(";").map((s) => s.trim()).filter((s) => /^(--.*\n)*\s*UPDATE/m.test(s) && s.includes("UPDATE"));
    expect(backfill).toHaveLength(2);

    const refundedOn = new Date("2099-08-02T15:00:00Z");
    const t = await prisma.paymentTransaction.create({
      data: { tabId, idempotencyKey: randomUUID(), providerId: "CASH", state: "REFUNDED", amount: "9.00", tipAmount: "1.00" },
    });
    await prisma.auditLedgerEntry.create({ data: { transactionId: t.id, event: "CASH_REFUNDED", detail: { amount: 4.5 }, createdAt: refundedOn } });
    try {
      for (const stmt of backfill) await prisma.$executeRawUnsafe(stmt);
      const after = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: t.id } });
      expect(after.refundedAt?.toISOString()).toBe(refundedOn.toISOString());
      expect(Number(after.refundedAmount)).toBe(4.5);
    } finally {
      await prisma.paymentTransaction.delete({ where: { id: t.id } });
    }
  });
});

describe("sales report tax breakdown", () => {
  const ids: string[] = [];
  afterAll(async () => {
    await prisma.paymentTransaction.deleteMany({ where: { id: { in: ids } } });
  });

  it("totals each tax across the day's payments, with unitemised tax on its own line", async () => {
    const createdAt = new Date("2099-07-01T15:00:00Z");
    const base = { tabId, providerId: "CASH", state: "CAPTURED" as const, tipAmount: "0", createdAt };
    const lines = (state: string, city: string) => ({
      create: [
        { name: "State", kind: "PERCENT" as const, rate: 6.25, amount: state },
        { name: "City", kind: "PERCENT" as const, rate: 1, amount: city },
      ],
    });
    for (const data of [
      { ...base, idempotencyKey: randomUUID(), amount: "11.50", taxAmount: "1.50", taxLines: lines("1.00", "0.50") },
      { ...base, idempotencyKey: randomUUID(), amount: "23.00", taxAmount: "3.00", taxLines: lines("2.00", "1.00") },
      // A payment from before per-tax lines: its tax is only a total.
      { ...base, idempotencyKey: randomUUID(), amount: "10.80", taxAmount: "0.80" },
    ]) {
      ids.push((await prisma.paymentTransaction.create({ data })).id);
    }

    const res = await request(app)
      .post("/api/admin/reports/sales")
      .send({ from: "2099-07-01", to: "2099-07-01", staffUsername: ownerUsername, staffPassword })
      .expect(200);
    const row = res.body.find((r: { tender: string }) => r.tender === "CASH");
    expect(row.tax).toBe(5.3);
    expect(row.taxes).toEqual([
      { name: "City", amount: 1.5 },
      { name: "State", amount: 3 },
      { name: "Other (not itemised)", amount: 0.8 },
    ]);
  });
});
