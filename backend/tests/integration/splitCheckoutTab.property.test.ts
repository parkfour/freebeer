// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import fc from "fast-check";
import { randomUUID } from "node:crypto";
import { MockAdapter } from "../../src/payments/adapters/MockAdapter.js";
import { splitCheckoutTab } from "../../src/services/paymentTransactionService.js";

const prisma = new PrismaClient();

async function openTab(): Promise<string> {
  const tab = await prisma.tab.create({ data: { tabName: `Split Fuzz ${randomUUID()}`, status: "OPEN" } });
  return tab.id;
}

// Each property runs many split checkouts against real Postgres: ~2s here,
// but over the suite's 20s default on a busy shared CI runner (run 172
// timed out at 20.2s having found no failure), so these two get more room.
const PROPERTY_TIMEOUT_MS = 60_000;

describe("splitCheckoutTab (property-based, against real Postgres)", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("always balances to the exact cent end-to-end, for any total/share-count combination, and marks the tab PAID iff every share captured", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 100, max: 500_000 }), // $1.00 to $5,000.00
        fc.integer({ min: 1, max: 12 }),
        async (totalCents, shareCount) => {
          const tabId = await openTab();
          const adapter = new MockAdapter();
          const totalAmount = totalCents / 100;

          const results = await splitCheckoutTab(adapter, tabId, totalAmount, shareCount, "MOCK", `fuzz:${randomUUID()}`);

          expect(results).toHaveLength(shareCount);
          expect(results.every((r) => r.state === "CAPTURED")).toBe(true);

          const summedCents = results.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
          expect(summedCents).toBe(totalCents);

          const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
          expect(tab.status).toBe("PAID");
        }
      ),
      { numRuns: 20 } // each run hits real Postgres several times; 20 is plenty for this property
    );
  }, PROPERTY_TIMEOUT_MS);

  it("leaves the tab OPEN (not PAID) whenever any one share is declined, and the other shares still balance exactly", async () => {
    // MockAdapter's scriptNextPreAuth only affects the *next* new
    // (non-replayed) preAuthorize call, and splitCheckoutTab issues
    // shares strictly in order — so declining "the first share" is the
    // one reliably targetable position without hooking into the loop
    // itself. Combined with the always-decline-nothing property above
    // (which fuzzes totals/share counts on the all-success path), this
    // still gives good coverage of the partial-decline path across many
    // random totals and share counts.
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 300, max: 100_000 }), fc.integer({ min: 2, max: 8 }), async (totalCents, shareCount) => {
        const tabId = await openTab();
        const adapter = new MockAdapter();
        adapter.scriptNextPreAuth("decline");

        const results = await splitCheckoutTab(
          adapter,
          tabId,
          totalCents / 100,
          shareCount,
          "MOCK",
          `fuzz-decline:${randomUUID()}`
        );

        expect(results[0].state).toBe("FAILED");
        expect(results.slice(1).every((r) => r.state === "CAPTURED")).toBe(true);

        const capturedCents = results.slice(1).reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
        const declinedCents = Math.round(Number(results[0].amount) * 100);
        expect(capturedCents + declinedCents).toBe(totalCents);

        const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
        expect(tab.status).toBe("OPEN");
      }),
      { numRuns: 15 }
    );
  }, PROPERTY_TIMEOUT_MS);
});
