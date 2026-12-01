// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach } from "vitest";
import { MockAdapter } from "../../src/payments/adapters/MockAdapter.js";

describe("MockAdapter", () => {
  let adapter: MockAdapter;

  beforeEach(() => {
    adapter = new MockAdapter();
  });

  it("approves a pre-authorization by default with a tokenized provider transaction id", async () => {
    const result = await adapter.preAuthorize({ amount: 21.5, idempotencyKey: "key-1" });
    expect(result.success).toBe(true);
    expect(result.providerTransactionId).toMatch(/^mock_pi_/);
    expect(result.cardLastFour).toMatch(/^\d{4}$/);
  });

  it("simulates a decline when scripted", async () => {
    adapter.scriptNextPreAuth("decline");
    const result = await adapter.preAuthorize({ amount: 21.5, idempotencyKey: "key-2" });
    expect(result.success).toBe(false);
    expect(result.declineReason).toBeTruthy();
  });

  it("forces a decline via metadata without global scripted state", async () => {
    const result = await adapter.preAuthorize({
      amount: 21.5,
      idempotencyKey: "key-3",
      metadata: { forceDecline: true },
    });
    expect(result.success).toBe(false);
  });

  it("replays the cached result for a repeated idempotency key instead of charging again", async () => {
    const first = await adapter.preAuthorize({ amount: 10, idempotencyKey: "same-key" });
    const second = await adapter.preAuthorize({ amount: 10, idempotencyKey: "same-key" });

    expect(second).toEqual(first);
    expect(adapter.distinctPreAuthCount).toBe(1);
  });

  it("captures a previously authorized transaction", async () => {
    const auth = await adapter.preAuthorize({ amount: 15, idempotencyKey: "cap-auth" });
    const capture = await adapter.capture({
      providerTransactionId: auth.providerTransactionId!,
      idempotencyKey: "cap-key",
    });
    expect(capture.success).toBe(true);
    expect(adapter.distinctCaptureCount).toBe(1);
  });

  it("replays a repeated capture idempotency key without capturing twice", async () => {
    const auth = await adapter.preAuthorize({ amount: 15, idempotencyKey: "cap-auth-2" });
    const first = await adapter.capture({ providerTransactionId: auth.providerTransactionId!, idempotencyKey: "cap-key-2" });
    const second = await adapter.capture({ providerTransactionId: auth.providerTransactionId!, idempotencyKey: "cap-key-2" });
    expect(second).toEqual(first);
    expect(adapter.distinctCaptureCount).toBe(1);
  });

  it("fails to capture an unknown provider transaction id", async () => {
    const result = await adapter.capture({ providerTransactionId: "does-not-exist", idempotencyKey: "cap-key-3" });
    expect(result.success).toBe(false);
  });

  it("simulates a capture failure when scripted", async () => {
    const auth = await adapter.preAuthorize({ amount: 15, idempotencyKey: "cap-auth-3" });
    adapter.scriptNextCapture("decline");
    const result = await adapter.capture({ providerTransactionId: auth.providerTransactionId!, idempotencyKey: "cap-key-4" });
    expect(result.success).toBe(false);
  });

  it("refunds a captured transaction and is idempotent on repeated calls", async () => {
    const auth = await adapter.preAuthorize({ amount: 15, idempotencyKey: "ref-auth" });
    await adapter.capture({ providerTransactionId: auth.providerTransactionId!, idempotencyKey: "ref-cap" });

    const first = await adapter.refund({ providerTransactionId: auth.providerTransactionId!, idempotencyKey: "ref-key" });
    const second = await adapter.refund({ providerTransactionId: auth.providerTransactionId!, idempotencyKey: "ref-key" });

    expect(first.success).toBe(true);
    expect(second).toEqual(first);
    expect(adapter.distinctRefundCount).toBe(1);
  });

  it("adjusts a tip and is idempotent on repeated calls", async () => {
    const auth = await adapter.preAuthorize({ amount: 15, idempotencyKey: "tip-auth" });
    const first = await adapter.adjustTip({
      providerTransactionId: auth.providerTransactionId!,
      tipAmount: 3,
      idempotencyKey: "tip-key",
    });
    const second = await adapter.adjustTip({
      providerTransactionId: auth.providerTransactionId!,
      tipAmount: 3,
      idempotencyKey: "tip-key",
    });
    expect(first.success).toBe(true);
    expect(second).toEqual(first);
    expect(adapter.distinctTipAdjustCount).toBe(1);
  });

  it("reports itself online", async () => {
    const status = await adapter.getStatus();
    expect(status.online).toBe(true);
  });
});
