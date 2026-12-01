// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient, type TabStatus } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { MockAdapter } from "../../src/payments/adapters/MockAdapter.js";
import {
  preAuthorizeTab,
  captureTransaction,
  refundTransaction,
  adjustTransactionTip,
  splitCheckoutTab,
  markTabPaid,
  chargeLateTip,
  InvalidTransactionStateError,
  NoSavedPaymentMethodError,
} from "../../src/services/paymentTransactionService.js";

const prisma = new PrismaClient();

async function openTab(): Promise<string> {
  const tab = await prisma.tab.create({
    data: { tabName: `Payment Engine Test ${randomUUID()}`, status: "OPEN" as TabStatus },
  });
  return tab.id;
}

describe("Milestone 3: payment engine edge cases", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("Network Timeout During Charge", () => {
    it("recovers from a crash between processor authorization and the DB save without double-charging", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const idempotencyKey = randomUUID();

      // Simulate the crash: the first attempt got as far as creating the
      // PENDING row and calling the adapter (so the processor's own
      // idempotency cache now has this key) but the process died before
      // the second transaction recorded the outcome — the row is stuck
      // PENDING, exactly as getOrCreatePendingTransaction leaves it.
      await prisma.paymentTransaction.create({
        data: { tabId, providerId: "MOCK", amount: 10, idempotencyKey, state: "PENDING" },
      });
      const firstAttemptResult = await adapter.preAuthorize({ amount: 10, idempotencyKey });
      expect(firstAttemptResult.success).toBe(true);
      expect(adapter.distinctPreAuthCount).toBe(1);

      // The retry (as a client would send after a timeout, unsure whether
      // the first attempt landed) resumes from the stuck PENDING row and
      // re-calls the adapter with the *same* key — the adapter (mimicking
      // real processor-side idempotency dedup) replays the cached result
      // instead of authorizing a second time.
      const recovered = await preAuthorizeTab(adapter, tabId, 10, "MOCK", idempotencyKey);

      expect(recovered.state).toBe("AUTHORIZED");
      expect(recovered.providerTransactionId).toBe(firstAttemptResult.providerTransactionId);
      expect(adapter.distinctPreAuthCount).toBe(1); // no second charge at the processor
    });

    it("recovers from a crash between capture authorization and the DB save without double-capturing", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      expect(authorized.state).toBe("AUTHORIZED");

      const captureKey = randomUUID();
      // Simulate the crash: the processor already captured the charge
      // (its idempotency cache now holds this key) but our row is still
      // AUTHORIZED because the process died before writing CAPTURED.
      const firstAttemptResult = await adapter.capture({
        providerTransactionId: authorized.providerTransactionId!,
        idempotencyKey: captureKey,
      });
      expect(firstAttemptResult.success).toBe(true);
      expect(adapter.distinctCaptureCount).toBe(1);

      const recovered = await captureTransaction(adapter, authorized.id, captureKey);
      await markTabPaid(tabId); // what checkoutTab does on a successful capture

      expect(recovered.state).toBe("CAPTURED");
      expect(adapter.distinctCaptureCount).toBe(1); // no second capture at the processor

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("PAID");
    });
  });

  describe("Card Decline & Recovery", () => {
    it("declines a pre-auth cleanly, leaving the tab untouched, then a retry with a new idempotency key succeeds", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      adapter.scriptNextPreAuth("decline");

      const declined = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      expect(declined.state).toBe("FAILED");
      expect(declined.declineReason).toBeTruthy();

      const tabAfterDecline = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tabAfterDecline.status).toBe("OPEN");
      expect(tabAfterDecline.cardLastFour).toBeNull();

      // Recovery: staff tries again (e.g. a different card), a fresh
      // idempotency key for a genuinely new attempt.
      const retried = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      expect(retried.state).toBe("AUTHORIZED");

      const captured = await captureTransaction(adapter, retried.id, randomUUID());
      await markTabPaid(tabId);
      expect(captured.state).toBe("CAPTURED");

      const paidTab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(paidTab.status).toBe("PAID");
    });

    it("rolls back cleanly when capture is declined after a successful pre-auth — the tab is not marked PAID", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      expect(authorized.state).toBe("AUTHORIZED");

      adapter.scriptNextCapture("decline");
      const captureResult = await captureTransaction(adapter, authorized.id, randomUUID());

      expect(captureResult.state).toBe("FAILED");
      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("OPEN");
      expect(tab.closedAt).toBeNull();
    });
  });

  describe("Partial Approvals & Split Bills", () => {
    it("splits a tab across several cards, balancing exactly to the cent even when it doesn't divide evenly", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const totalAmount = 10.0; // not evenly divisible by 3

      const transactions = await splitCheckoutTab(adapter, tabId, totalAmount, 3, "MOCK", `split:${randomUUID()}`);

      expect(transactions).toHaveLength(3);
      expect(transactions.every((t) => t.state === "CAPTURED")).toBe(true);

      const totalCents = transactions.reduce((sum, t) => sum + Math.round(Number(t.amount) * 100), 0);
      expect(totalCents).toBe(Math.round(totalAmount * 100));

      const tab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(tab.status).toBe("PAID");
    });

    it("continues processing the remaining shares when one card in a split declines", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      adapter.scriptNextPreAuth("decline"); // only the first *new* preAuthorize call is affected

      const transactions = await splitCheckoutTab(adapter, tabId, 9.0, 3, "MOCK", `split:${randomUUID()}`);

      expect(transactions).toHaveLength(3);
      expect(transactions[0].state).toBe("FAILED");
      expect(transactions[1].state).toBe("CAPTURED");
      expect(transactions[2].state).toBe("CAPTURED");

      // The two successful shares still balance to their exact expected
      // amounts even though the first was declined.
      expect(Number(transactions[1].amount) + Number(transactions[2].amount)).toBeCloseTo(6.0, 5);
    });
  });

  describe("Post-Transaction Tip Adjustment", () => {
    it("adjusts the tip on a captured transaction after the tab has already been paid and closed", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      const captured = await captureTransaction(adapter, authorized.id, randomUUID());
      await markTabPaid(tabId);
      expect(captured.state).toBe("CAPTURED");

      const paidTab = await prisma.tab.findUniqueOrThrow({ where: { id: tabId } });
      expect(paidTab.status).toBe("PAID"); // tab is already closed before the tip is touched

      const adjusted = await adjustTransactionTip(adapter, captured.id, 2.5, randomUUID());

      expect(adjusted.state).toBe("CAPTURED"); // state is unchanged by a tip adjustment
      expect(Number(adjusted.tipAmount)).toBeCloseTo(2.5, 5);

      const auditEntry = await prisma.auditLedgerEntry.findFirstOrThrow({
        where: { transactionId: captured.id, event: "TIP_ADJUSTED" },
      });
      expect(auditEntry.detail).toMatchObject({ previousTip: "0", newTip: 2.5 });
    });

    it("rejects a tip adjustment on a transaction that hasn't been captured yet", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());

      await expect(adjustTransactionTip(adapter, authorized.id, 1, randomUUID())).rejects.toThrow(
        InvalidTransactionStateError
      );
    });

    it("rejects a negative tip amount", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      const captured = await captureTransaction(adapter, authorized.id, randomUUID());

      await expect(adjustTransactionTip(adapter, captured.id, -1, randomUUID())).rejects.toThrow(RangeError);
    });
  });

  describe("Refunds", () => {
    it("refunds a captured transaction, and a repeated refund call is a safe no-op", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      const captured = await captureTransaction(adapter, authorized.id, randomUUID());

      const refundKey = randomUUID();
      const refunded = await refundTransaction(adapter, captured.id, undefined, refundKey);
      expect(refunded.state).toBe("REFUNDED");
      expect(adapter.distinctRefundCount).toBe(1);

      // Idempotent replay with the same key: no second refund call.
      const replay = await refundTransaction(adapter, captured.id, undefined, refundKey);
      expect(replay.state).toBe("REFUNDED");
      expect(adapter.distinctRefundCount).toBe(1);
    });

    it("resolves an omitted amount to the transaction's full captured total before reaching the adapter", async () => {
      // Verified live 2026-09-01: Square's RefundPayment requires
      // amount_money outright — there's no "omit for a full refund" the
      // way Stripe's API allows — so refundTransaction must never pass
      // amount: undefined through to the adapter.
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());
      const captured = await captureTransaction(adapter, authorized.id, randomUUID());

      const refunded = await refundTransaction(adapter, captured.id, undefined, randomUUID());

      expect(refunded.state).toBe("REFUNDED");
      expect((refunded.gatewayResponseRaw as { amount?: number })?.amount).toBe(10);
    });

    it("rejects refunding a transaction that was never captured", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID());

      await expect(refundTransaction(adapter, authorized.id, undefined, randomUUID())).rejects.toThrow(
        InvalidTransactionStateError
      );
    });
  });

  describe("Late Tips (charging a saved card after the tab already closed)", () => {
    it("saves a card when requested, and charges it as a brand-new transaction after the tab is PAID and closed", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID(), true);
      expect(authorized.providerCustomerId).toBeTruthy();
      expect(authorized.savedPaymentMethodId).toBeTruthy();
      expect(authorized.cardSaveConsentGiven).toBe(true);
      expect(authorized.cardSaveConsentAt).not.toBeNull();

      const captured = await captureTransaction(adapter, authorized.id, randomUUID());
      await markTabPaid(tabId);
      expect(captured.state).toBe("CAPTURED");

      const lateTip = await chargeLateTip(adapter, captured.id, 2.5, randomUUID());

      expect(lateTip.state).toBe("CAPTURED");
      expect(lateTip.parentTransactionId).toBe(captured.id);
      expect(Number(lateTip.tipAmount)).toBeCloseTo(2.5, 5);
      expect(Number(lateTip.amount)).toBe(0);
      expect(adapter.distinctSavedChargeCount).toBe(1);

      // The original, already-CAPTURED transaction is untouched — a late
      // tip is its own separate charge, not a mutation of the original.
      const original = await prisma.paymentTransaction.findUniqueOrThrow({ where: { id: captured.id } });
      expect(Number(original.tipAmount)).toBe(0);

      // Idempotent replay with the same key: no second charge.
      const idempotencyKey = randomUUID();
      const first = await chargeLateTip(adapter, captured.id, 1, idempotencyKey);
      const replay = await chargeLateTip(adapter, captured.id, 1, idempotencyKey);
      expect(replay.id).toBe(first.id);
      expect(adapter.distinctSavedChargeCount).toBe(2); // one for the 2.5 tip above, one for this 1.0 tip
    });

    it("rejects a late tip when the guest never consented to saving a card at checkout", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID()); // no saveCardForLaterUse
      const captured = await captureTransaction(adapter, authorized.id, randomUUID());
      expect(captured.providerCustomerId).toBeNull();

      await expect(chargeLateTip(adapter, captured.id, 1, randomUUID())).rejects.toThrow(NoSavedPaymentMethodError);
    });

    it("rejects a late tip on a transaction that isn't CAPTURED", async () => {
      const tabId = await openTab();
      const adapter = new MockAdapter();
      const authorized = await preAuthorizeTab(adapter, tabId, 10, "MOCK", randomUUID(), true);

      await expect(chargeLateTip(adapter, authorized.id, 1, randomUUID())).rejects.toThrow(InvalidTransactionStateError);
    });
  });
});
