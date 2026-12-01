// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PaymentTransactionState } from "@prisma/client";

export type PaymentEvent =
  | { type: "AUTHORIZE_SUCCEEDED" }
  | { type: "AUTHORIZE_FAILED" }
  | { type: "CAPTURE_SUCCEEDED" }
  | { type: "CAPTURE_FAILED" }
  | { type: "REFUND_SUCCEEDED" };

export class InvalidPaymentTransitionError extends Error {
  constructor(state: PaymentTransactionState, event: PaymentEvent["type"]) {
    super(`Invalid payment transition: cannot handle event "${event}" in state "${state}"`);
    this.name = "InvalidPaymentTransitionError";
  }
}

const TERMINAL_STATES: ReadonlySet<PaymentTransactionState> = new Set(["FAILED", "REFUNDED"]);

const TRANSITIONS: Record<PaymentTransactionState, Partial<Record<PaymentEvent["type"], PaymentTransactionState>>> = {
  PENDING: {
    AUTHORIZE_SUCCEEDED: "AUTHORIZED",
    AUTHORIZE_FAILED: "FAILED",
  },
  AUTHORIZED: {
    CAPTURE_SUCCEEDED: "CAPTURED",
    CAPTURE_FAILED: "FAILED",
  },
  CAPTURED: {
    REFUND_SUCCEEDED: "REFUNDED",
  },
  FAILED: {},
  REFUNDED: {},
};

/**
 * Enforces the payment TRANSACTION lifecycle (distinct from a physical
 * terminal's own connection state): PENDING -> AUTHORIZED -> CAPTURED ->
 * REFUNDED, with FAILED reachable from PENDING or AUTHORIZED. Guarantees a
 * transaction can never be captured twice, refunded twice, or refunded
 * before it's captured — the same guarantee PaymentTransactionService
 * relies on when applying a state change to a DB row inside a serializable
 * transaction.
 */
export class PaymentStateMachine {
  private state: PaymentTransactionState;

  constructor(initialState: PaymentTransactionState = "PENDING") {
    this.state = initialState;
  }

  getState(): PaymentTransactionState {
    return this.state;
  }

  isTerminal(): boolean {
    return TERMINAL_STATES.has(this.state);
  }

  send(event: PaymentEvent): PaymentTransactionState {
    const nextState = TRANSITIONS[this.state][event.type];
    if (!nextState) {
      throw new InvalidPaymentTransitionError(this.state, event.type);
    }
    this.state = nextState;
    return this.state;
  }
}
