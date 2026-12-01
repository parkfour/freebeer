// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import type { PaymentTransactionState } from "@prisma/client";
import { PaymentStateMachine, InvalidPaymentTransitionError, type PaymentEvent } from "../../src/payments/PaymentStateMachine.js";

const EVENTS: PaymentEvent["type"][] = [
  "AUTHORIZE_SUCCEEDED",
  "AUTHORIZE_FAILED",
  "CAPTURE_SUCCEEDED",
  "CAPTURE_FAILED",
  "REFUND_SUCCEEDED",
];

// An independently-written reference model of the SAME business rules
// (PENDING -> AUTHORIZED/FAILED -> CAPTURED -> REFUNDED) the class is
// documented to enforce — deliberately not copy-pasted from
// PaymentStateMachine.ts's own TRANSITIONS table, so this test is an
// oracle for the class's behavior rather than a mirror of its source.
// A missing entry means "no legal transition from this state on this event."
const REFERENCE_MODEL: Record<PaymentTransactionState, Partial<Record<PaymentEvent["type"], PaymentTransactionState>>> = {
  PENDING: { AUTHORIZE_SUCCEEDED: "AUTHORIZED", AUTHORIZE_FAILED: "FAILED" },
  AUTHORIZED: { CAPTURE_SUCCEEDED: "CAPTURED", CAPTURE_FAILED: "FAILED" },
  CAPTURED: { REFUND_SUCCEEDED: "REFUNDED" },
  FAILED: {},
  REFUNDED: {},
};

const eventSequenceArb = fc.array(fc.constantFrom(...EVENTS), { minLength: 0, maxLength: 30 });

describe("PaymentStateMachine (model-based fuzzing)", () => {
  it("matches an independent reference model for any random sequence of events, and no exception type other than InvalidPaymentTransitionError is ever thrown", () => {
    fc.assert(
      fc.property(eventSequenceArb, (events) => {
        const sm = new PaymentStateMachine("PENDING");
        let referenceState: PaymentTransactionState = "PENDING";

        for (const eventType of events) {
          const expectedNext: PaymentTransactionState | undefined = REFERENCE_MODEL[referenceState][eventType];

          if (expectedNext === undefined) {
            expect(() => sm.send({ type: eventType })).toThrow(InvalidPaymentTransitionError);
            expect(sm.getState()).toBe(referenceState); // a rejected event must never change state
          } else {
            const returned = sm.send({ type: eventType });
            referenceState = expectedNext;
            expect(returned).toBe(referenceState);
            expect(sm.getState()).toBe(referenceState);
          }
        }
      })
    );
  });

  it("isTerminal() is monotonic: once true, no further event in the sequence ever moves the state or flips it back to false", () => {
    fc.assert(
      fc.property(eventSequenceArb, (events) => {
        const sm = new PaymentStateMachine("PENDING");
        let sawTerminal = false;
        let frozenState: PaymentTransactionState | null = null;

        for (const eventType of events) {
          if (sawTerminal) {
            expect(() => sm.send({ type: eventType })).toThrow(InvalidPaymentTransitionError);
            expect(sm.getState()).toBe(frozenState);
            expect(sm.isTerminal()).toBe(true);
            continue;
          }
          try {
            sm.send({ type: eventType });
          } catch {
            // Legal-or-not, only isTerminal()'s own transition into "true" matters below.
          }
          if (sm.isTerminal()) {
            sawTerminal = true;
            frozenState = sm.getState();
          }
        }
      })
    );
  });

  it("CAPTURED is only ever reached with AUTHORIZED as the immediately preceding state (no skipping a step)", () => {
    fc.assert(
      fc.property(eventSequenceArb, (events) => {
        const sm = new PaymentStateMachine("PENDING");

        for (const eventType of events) {
          const stateBeforeThisEvent = sm.getState();
          try {
            sm.send({ type: eventType });
          } catch {
            continue;
          }
          if (sm.getState() === "CAPTURED") {
            expect(stateBeforeThisEvent).toBe("AUTHORIZED");
          }
          if (sm.getState() === "REFUNDED") {
            expect(stateBeforeThisEvent).toBe("CAPTURED");
          }
        }
      })
    );
  });

  it("constructing from any valid initial state only ever allows the transitions that state's own outgoing edges permit", () => {
    fc.assert(
      fc.property(fc.constantFrom<PaymentTransactionState>("PENDING", "AUTHORIZED", "CAPTURED", "FAILED", "REFUNDED"), fc.constantFrom(...EVENTS), (initialState, eventType) => {
        const sm = new PaymentStateMachine(initialState);
        const expectedNext = REFERENCE_MODEL[initialState][eventType];

        if (expectedNext === undefined) {
          expect(() => sm.send({ type: eventType })).toThrow(InvalidPaymentTransitionError);
        } else {
          expect(sm.send({ type: eventType })).toBe(expectedNext);
        }
      })
    );
  });
});
