// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { getPaymentRegistry, resetPaymentRegistry, type MockAdapter } from "../../src/payments/index.js";

const prisma = new PrismaClient();
const app = createApp();

let mockAdapter: MockAdapter;
let sessionId: string | null = null;

beforeAll(async () => {
  // Self-heal a leftover OPEN session from a previous failed run — see the
  // identical comment in cashCheckout.test.ts / cashDrawer.test.ts. This
  // shared till is a real persistent singleton row in the test database.
  await prisma.cashDrawerSession.updateMany({ where: { status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });
});

afterAll(async () => {
  resetPaymentRegistry();
  await prisma.$disconnect();
});

beforeEach(async () => {
  // Fresh registry (and thus a fresh MockAdapter, own idempotency caches
  // and scripted-outcome state) per test — same pattern as
  // paymentEndpoints.test.ts. The route layer defaults to
  // PAYMENT_PROVIDER=MOCK, so it resolves to this same registry-cached
  // instance.
  resetPaymentRegistry();
  mockAdapter = (await getPaymentRegistry().load("MOCK", {})) as MockAdapter;

  const res = await request(app).post("/api/cash-drawer/sessions").send({ startingFloat: 100 }).expect(201);
  sessionId = res.body.id;
});

afterEach(async () => {
  if (sessionId) {
    await request(app).patch(`/api/cash-drawer/sessions/${sessionId}/close`).send({ countedAmount: 100 });
    sessionId = null;
  }
});

function idemKey(): string {
  return randomUUID();
}

// Per-share split routes never derive their amount from a tab's real order
// items (they trust the caller-supplied `amount`, sliced server-side by
// splitAmountIntoShares — same precedent as the existing bulk
// /split-checkout route) — so, unlike cashCheckout.test.ts, no tap/item/
// variant fixtures are needed here, just a plain open tab.
async function openTab(): Promise<string> {
  const res = await request(app).post("/api/tabs").send({ tabName: `Split Share Test ${randomUUID()}` }).expect(201);
  return res.body.id as string;
}

function cardShare(tabId: string, amount: number, shareCount: number, shareIndex: number, key: string, retryAttempt = 0) {
  return request(app)
    .post(`/api/tabs/${tabId}/split-checkout/card-share`)
    .set("Idempotency-Key", key)
    .send({ amount, shareCount, shareIndex, retryAttempt });
}

function cashShare(
  tabId: string,
  amount: number,
  shareCount: number,
  shareIndex: number,
  amountTendered: number,
  key: string,
  staffName?: string,
  retryAttempt = 0
) {
  return request(app)
    .post(`/api/tabs/${tabId}/split-checkout/cash-share`)
    .set("Idempotency-Key", key)
    .send({ amount, shareCount, shareIndex, amountTendered, staffName, retryAttempt });
}

describe("POST /api/tabs/:id/split-checkout/{card,cash}-share", () => {
  it("settles a pure-cash 3-way split only after the third share, balancing exactly to the cent", async () => {
    const tabId = await openTab();
    const key = idemKey();
    const amount = 10.0; // not evenly divisible by 3

    const first = await cashShare(tabId, amount, 3, 0, 4, key).expect(200);
    expect(first.body.tab.status).toBe("OPEN");

    const second = await cashShare(tabId, amount, 3, 1, 4, key).expect(200);
    expect(second.body.tab.status).toBe("OPEN");

    const third = await cashShare(tabId, amount, 3, 2, 4, key).expect(200);
    expect(third.body.tab.status).toBe("PAID");

    const totalCents = [first, second, third].reduce((sum, r) => sum + Math.round(Number(r.body.transaction.amount) * 100), 0);
    expect(totalCents).toBe(Math.round(amount * 100));
  });

  it("settles a mixed cash/card/cash split only once every share is captured, not after two of three", async () => {
    const tabId = await openTab();
    const key = idemKey();
    const amount = 30.0;

    const share0 = await cashShare(tabId, amount, 3, 0, 10, key).expect(200);
    expect(share0.body.tab.status).toBe("OPEN");

    const share1 = await cardShare(tabId, amount, 3, 1, key).expect(200);
    expect(share1.body.transaction.state).toBe("CAPTURED");
    expect(share1.body.tab.status).toBe("OPEN");

    const share2 = await cashShare(tabId, amount, 3, 2, 15, key).expect(200);
    expect(share2.body.tab.status).toBe("PAID");
  });

  it("a declined card share doesn't mark the tab paid, and is retryable at the same share index", async () => {
    const tabId = await openTab();
    const key = idemKey();
    const amount = 9.0;

    await cashShare(tabId, amount, 3, 0, 3, key).expect(200);

    mockAdapter.scriptNextPreAuth("decline");
    const declined = await cardShare(tabId, amount, 3, 1, key).expect(200);
    expect(declined.body.transaction.state).toBe("FAILED");
    expect(declined.body.tab.status).toBe("OPEN");

    // Retry the SAME share index under the SAME split key but a
    // *different* retryAttempt — a FAILED preauth is a terminal,
    // permanently-cached idempotency-key outcome (preAuthorizeTab never
    // re-calls the adapter for a key it's already resolved), so a genuine
    // retry needs a fresh key, exactly like every other declined-charge
    // recovery in this app.
    const retried = await cardShare(tabId, amount, 3, 1, key, 1).expect(200);
    expect(retried.body.transaction.state).toBe("CAPTURED");

    await cashShare(tabId, amount, 3, 2, 3, key);
    const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
    expect(tab.status).toBe("PAID");
  });

  it("rejects a cash share tendered below that share's own amount, with no side effects, and is retryable", async () => {
    const tabId = await openTab();
    const key = idemKey();

    const res = await cashShare(tabId, 9.0, 3, 0, 1, key).expect(400);
    expect(res.body.error).toMatch(/less than/);

    const txn = await prisma.paymentTransaction.findUnique({ where: { idempotencyKey: `${key}:0` } });
    expect(txn).toBeNull();

    const retried = await cashShare(tabId, 9.0, 3, 0, 5, key).expect(200);
    expect(retried.body.transaction.state).toBe("CAPTURED");
  });

  it("rejects an out-of-range shareIndex on both routes", async () => {
    const tabId = await openTab();
    await cardShare(tabId, 9.0, 3, 3, idemKey()).expect(400);
    await cardShare(tabId, 9.0, 3, -1, idemKey()).expect(400);
    await cashShare(tabId, 9.0, 3, 3, 5, idemKey()).expect(400);
  });

  it("is idempotent: retrying the same split key and share index does not double-record a cash drawer event or re-kick the drawer", async () => {
    const tabId = await openTab();
    const key = idemKey();

    const first = await cashShare(tabId, 9.0, 3, 0, 3, key).expect(200);
    const second = await cashShare(tabId, 9.0, 3, 0, 3, key).expect(200);

    expect(second.body.transaction.id).toBe(first.body.transaction.id);
    const events = await prisma.cashDrawerEvent.findMany({ where: { paymentTransactionId: first.body.transaction.id } });
    expect(events).toHaveLength(1);
  });

  it("rejects a cash share when no cash drawer session is open", async () => {
    await request(app).patch(`/api/cash-drawer/sessions/${sessionId}/close`).send({ countedAmount: 100 }).expect(200);
    sessionId = null;

    const tabId = await openTab();
    const res = await cashShare(tabId, 9.0, 3, 0, 3, idemKey()).expect(409);
    expect(res.body.error).toMatch(/No cash drawer session/);
  });

  it("requires an Idempotency-Key header on both routes", async () => {
    const tabId = await openTab();
    await request(app).post(`/api/tabs/${tabId}/split-checkout/card-share`).send({ amount: 9, shareCount: 3, shareIndex: 0 }).expect(400);
    await request(app)
      .post(`/api/tabs/${tabId}/split-checkout/cash-share`)
      .send({ amount: 9, shareCount: 3, shareIndex: 0, amountTendered: 3 })
      .expect(400);
  });
});

describe("split payments record their share of each tax", () => {
  const suffix = randomUUID();

  // Two $10 pints charged state 6.25%, a 10¢ levy and a compound 1% city
  // tax: the whole tab records state 1.25, levy 0.20, city 0.21 (see
  // taxLines.test.ts), $21.66 in all.
  async function multiTaxTab(): Promise<string> {
    const category = await prisma.taxCategory.create({
      data: {
        name: `Split multi-tax ${randomUUID()}`,
        taxes: {
          create: [
            { name: `State ${suffix} ${randomUUID()}`, amount: "6.25", sortOrder: 1 },
            { name: `Levy ${suffix} ${randomUUID()}`, kind: "FLAT_PER_ITEM", amount: "0.10", sortOrder: 2 },
            { name: `City ${suffix} ${randomUUID()}`, amount: 1, sortOrder: 3, compound: true },
          ],
        },
      },
    });
    const item = await prisma.item.create({ data: { name: `Split Beer ${suffix}`, category: "DRAFT", taxCategoryId: category.id } });
    const variant = await prisma.itemVariant.create({ data: { itemId: item.id, name: "Pint", price: "10.00" } });
    const tabId = await openTab();
    await prisma.orderItem.createMany({
      data: [0, 1].map(() => ({ tabId, variantId: variant.id, price: "10.00", volumeOzDeducted: 0 })),
    });
    return tabId;
  }

  async function taxesByShare(tabId: string) {
    const txns = await prisma.paymentTransaction.findMany({
      where: { tabId, state: "CAPTURED" },
      include: { taxLines: true },
      orderBy: { idempotencyKey: "asc" },
    });
    const perTax = new Map<string, number>();
    for (const t of txns) {
      expect(Number(t.taxAmount)).toBeCloseTo(t.taxLines.reduce((s, l) => s + Number(l.amount), 0), 2);
      for (const l of t.taxLines) {
        const name = l.name.split(" ")[0];
        perTax.set(name, Math.round(((perTax.get(name) ?? 0) + Number(l.amount)) * 100) / 100);
      }
    }
    return { txns, perTax: Object.fromEntries(perTax) };
  }

  afterAll(async () => {
    await prisma.tab.deleteMany({ where: { orderItems: { some: { variant: { item: { name: `Split Beer ${suffix}` } } } } } });
    await prisma.item.deleteMany({ where: { name: `Split Beer ${suffix}` } });
    await prisma.taxCategory.deleteMany({ where: { taxes: { some: { name: { contains: suffix } } } } });
    await prisma.tax.deleteMany({ where: { name: { contains: suffix } } });
  });

  it("a mixed cash/card 3-way split adds back up to exactly the whole tab's tax lines", async () => {
    const tabId = await multiTaxTab();
    const key = idemKey();
    await cashShare(tabId, 21.66, 3, 0, 10, key).expect(200);
    await cardShare(tabId, 21.66, 3, 1, key).expect(200);
    // Replaying a captured card share must not record its tax twice.
    await cardShare(tabId, 21.66, 3, 1, key).expect(200);
    const last = await cashShare(tabId, 21.66, 3, 2, 10, key).expect(200);
    expect(last.body.tab.status).toBe("PAID");

    const { txns, perTax } = await taxesByShare(tabId);
    expect(txns).toHaveLength(3);
    expect(txns.every((t) => t.taxLines.length === 3)).toBe(true);
    expect(perTax).toEqual({ State: 1.25, Levy: 0.2, City: 0.21 });
    expect(txns.reduce((s, t) => s + Number(t.taxAmount), 0)).toBeCloseTo(1.66, 2);
  });

  it("the all-at-once card split records each share's tax too", async () => {
    const tabId = await multiTaxTab();
    const res = await request(app)
      .post(`/api/tabs/${tabId}/split-checkout`)
      .set("Idempotency-Key", idemKey())
      .send({ amount: 21.66, shareCount: 2 })
      .expect(200);
    expect(res.body.transactions.map((t: { taxAmount: string }) => Number(t.taxAmount))).toEqual([0.84, 0.82]); // each tax's odd cent goes to the first share
    expect((await taxesByShare(tabId)).perTax).toEqual({ State: 1.25, Levy: 0.2, City: 0.21 });
  });
});
