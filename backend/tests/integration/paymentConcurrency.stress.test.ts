// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { MockAdapter } from "../../src/payments/adapters/MockAdapter.js";
import {
  preAuthorizeTab,
  captureTransaction,
  adjustTransactionTip,
  markTabPaid,
} from "../../src/services/paymentTransactionService.js";

const prisma = new PrismaClient();

async function openTab(): Promise<string> {
  const tab = await prisma.tab.create({ data: { tabName: `Stress Test ${randomUUID()}`, status: "OPEN" } });
  return tab.id;
}

describe("Stress: payment engine under real concurrency", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("Concurrent pre-authorization with the SAME idempotency key (a client retrying without waiting for the first response)", () => {
    it("fans 20 truly-concurrent identical requests into exactly one adapter call and one row, and none of them error out", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const idempotencyKey = randomUUID();

      const results = await Promise.all(
        Array.from({ length: 20 }, () => preAuthorizeTab(adapter, tabId, 10, "MOCK", idempotencyKey))
      );

      // Every caller must get back the same logical transaction, and none
      // of them should have thrown or errored, even though 20 requests hit
      // the same not-yet-existing PENDING row at the same instant.
      const ids = new Set(results.map((r) => r.id));
      expect(ids.size).toBe(1);
      expect(results.every((r) => r.state === "AUTHORIZED")).toBe(true);

      expect(adapter.distinctPreAuthCount).toBe(1);
      expect(await prisma.paymentTransaction.count({ where: { tabId } })).toBe(1);
    });
  });

  describe("Concurrent capture with DIFFERENT idempotency keys on the same AUTHORIZED transaction", () => {
    it("still only captures once at the processor, even when the client generates a fresh key per attempt instead of reusing one", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      expect(authorized.state).toBe("AUTHORIZED");

      // Simulates a buggy or overly-eager client: N near-simultaneous
      // capture attempts against the SAME transaction, each with its OWN
      // idempotency key (so the adapter's own per-key dedup cache cannot
      // save us here — only the service's own concurrency control can).
      const results = await Promise.all(
        Array.from({ length: 10 }, () => captureTransaction(adapter, authorized.id, randomUUID()))
      );

      expect(results.every((r) => r.state === "CAPTURED")).toBe(true);
      expect(adapter.distinctCaptureCount).toBe(1); // never actually charged twice

      await markTabPaid(tabId); // what checkoutTab does on a successful capture
      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("PAID");
    });
  });

  describe("Concurrent tip adjustments on the same captured transaction", () => {
    it("applies exactly one final tip value with no lost update, even under concurrent adjustment attempts", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      const captured = await captureTransaction(adapter, authorized.id, randomUUID());
      expect(captured.state).toBe("CAPTURED");

      const tipAmounts = [1, 2, 3, 4, 5];
      await Promise.all(tipAmounts.map((tip) => adjustTransactionTip(adapter, captured.id, tip, randomUUID())));

      // Whichever one landed last wins — but there must BE a final,
      // internally-consistent state: the transaction's own tipAmount and
      // the audit ledger's last TIP_ADJUSTED entry must agree, and every
      // attempted value must appear exactly once in the ledger (no writes
      // silently lost to a race).
      const final = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: captured.id } });
      expect(tipAmounts).toContain(Number(final.tipAmount));

      const auditEntries = await prisma.auditLedgerEntry.findMany({
        where: { transactionId: captured.id, event: "TIP_ADJUSTED" },
        orderBy: { createdAt: "asc" },
      });
      expect(auditEntries).toHaveLength(tipAmounts.length);
      const loggedTips = auditEntries.map((e) => (e.detail as { newTip: number }).newTip).sort();
      expect(loggedTips).toEqual([...tipAmounts].sort());

      const lastEntry = auditEntries[auditEntries.length - 1];
      expect(Number(final.tipAmount)).toBe((lastEntry.detail as { newTip: number }).newTip);
    });
  });

  describe("Concurrent split-bill checkouts across independent tabs", () => {
    it("never cross-contaminates unrelated tabs' transactions under load", async () => {
      const adapter = new MockAdapter();
      const tabCount = 8;
      const tabIds = await Promise.all(Array.from({ length: tabCount }, () => openTab()));

      const results = await Promise.all(
        tabIds.map((tabId) => preAuthorizeTab(adapter, tabId, 10 + Math.random() * 90, "MOCK", randomUUID()))
      );

      // Each tab got its own distinct transaction, correctly scoped.
      const seenTabIds = new Set(results.map((r) => r.tabId));
      expect(seenTabIds.size).toBe(tabCount);
      for (const tabId of tabIds) {
        expect(await prisma.paymentTransaction.count({ where: { tabId } })).toBe(1);
      }
      expect(adapter.distinctPreAuthCount).toBe(tabCount);
    });
  });
});
