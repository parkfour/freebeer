// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { PaymentStateMachine, InvalidPaymentTransitionError } from "../../src/payments/PaymentStateMachine.js";

describe("PaymentStateMachine (transaction ledger)", () => {
  it("starts in the PENDING state", () => {
    const sm = new PaymentStateMachine();
    expect(sm.getState()).toBe("PENDING");
  });

  it("walks the happy path: PENDING -> AUTHORIZED -> CAPTURED -> REFUNDED", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_SUCCEEDED" });
    expect(sm.getState()).toBe("AUTHORIZED");

    sm.send({ type: "CAPTURE_SUCCEEDED" });
    expect(sm.getState()).toBe("CAPTURED");

    sm.send({ type: "REFUND_SUCCEEDED" });
    expect(sm.getState()).toBe("REFUNDED");
  });

  it("moves to FAILED when the pre-authorization is declined", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_FAILED" });
    expect(sm.getState()).toBe("FAILED");
  });

  it("moves to FAILED when a capture fails after a successful pre-auth", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_SUCCEEDED" });
    sm.send({ type: "CAPTURE_FAILED" });
    expect(sm.getState()).toBe("FAILED");
  });

  it("rejects capturing before an authorization has succeeded", () => {
    const sm = new PaymentStateMachine();
    expect(() => sm.send({ type: "CAPTURE_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
    expect(sm.getState()).toBe("PENDING");
  });

  it("rejects capturing twice — no double-capture", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_SUCCEEDED" });
    sm.send({ type: "CAPTURE_SUCCEEDED" });
    expect(() => sm.send({ type: "CAPTURE_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
    expect(sm.getState()).toBe("CAPTURED");
  });

  it("rejects refunding before a capture has succeeded", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_SUCCEEDED" });
    expect(() => sm.send({ type: "REFUND_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
    expect(sm.getState()).toBe("AUTHORIZED");
  });

  it("rejects refunding twice — no double-refund", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_SUCCEEDED" });
    sm.send({ type: "CAPTURE_SUCCEEDED" });
    sm.send({ type: "REFUND_SUCCEEDED" });
    expect(() => sm.send({ type: "REFUND_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
  });

  it("treats FAILED as terminal — no further transitions allowed", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_FAILED" });
    expect(() => sm.send({ type: "AUTHORIZE_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
    expect(() => sm.send({ type: "CAPTURE_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
  });

  it("treats REFUNDED as terminal — no further transitions allowed", () => {
    const sm = new PaymentStateMachine();
    sm.send({ type: "AUTHORIZE_SUCCEEDED" });
    sm.send({ type: "CAPTURE_SUCCEEDED" });
    sm.send({ type: "REFUND_SUCCEEDED" });
    expect(() => sm.send({ type: "REFUND_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
    expect(() => sm.send({ type: "CAPTURE_SUCCEEDED" })).toThrow(InvalidPaymentTransitionError);
  });

  it("can be constructed already in a known state, for loading an existing DB row", () => {
    const sm = new PaymentStateMachine("AUTHORIZED");
    expect(sm.getState()).toBe("AUTHORIZED");
    sm.send({ type: "CAPTURE_SUCCEEDED" });
    expect(sm.getState()).toBe("CAPTURED");
  });

  it("throws a descriptive error naming the offending state and event", () => {
    const sm = new PaymentStateMachine();
    try {
      sm.send({ type: "CAPTURE_SUCCEEDED" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidPaymentTransitionError);
      expect((err as Error).message).toMatch(/PENDING/);
      expect((err as Error).message).toMatch(/CAPTURE_SUCCEEDED/);
    }
  });

  it("exposes whether the current state is terminal", () => {
    expect(new PaymentStateMachine("PENDING").isTerminal()).toBe(false);
    expect(new PaymentStateMachine("AUTHORIZED").isTerminal()).toBe(false);
    expect(new PaymentStateMachine("CAPTURED").isTerminal()).toBe(false);
    expect(new PaymentStateMachine("FAILED").isTerminal()).toBe(true);
    expect(new PaymentStateMachine("REFUNDED").isTerminal()).toBe(true);
  });
});
