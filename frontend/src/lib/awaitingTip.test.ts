// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { hoursAwaitingTip, isStaleAwaitingTip, formatHoursAwaitingTip, STALE_AWAITING_TIP_HOURS } from "./awaitingTip";
import type { PaymentTransaction, Tab } from "../types";

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "AWAITING_TIP",
    openedAt: "2026-09-01T00:00:00.000Z",
    closedAt: null,
    orderItems: [],
    ...overrides,
  };
}

function authorizedTxn(createdAt: string, overrides: Partial<PaymentTransaction> = {}): PaymentTransaction {
  return {
    id: "txn-1",
    tabId: "tab-1",
    providerId: "MOCK",
    state: "AUTHORIZED",
    amount: "10.00",
    tipAmount: "0",
    providerTransactionId: "mock_pi_1",
    createdAt,
    ...overrides,
  };
}

describe("hoursAwaitingTip", () => {
  it("computes hours since the most recent AUTHORIZED transaction", () => {
    const tab = makeTab({ paymentTransactions: [authorizedTxn("2026-09-03T10:00:00.000Z")] });
    const now = new Date("2026-09-03T13:00:00.000Z");
    expect(hoursAwaitingTip(tab, now)).toBeCloseTo(3, 5);
  });

  it("uses the most recent AUTHORIZED transaction when several exist", () => {
    const tab = makeTab({
      paymentTransactions: [authorizedTxn("2026-09-01T00:00:00.000Z", { id: "old" }), authorizedTxn("2026-09-03T12:00:00.000Z", { id: "new" })],
    });
    const now = new Date("2026-09-03T13:00:00.000Z");
    expect(hoursAwaitingTip(tab, now)).toBeCloseTo(1, 5);
  });

  it("ignores CAPTURED/other-state transactions, only considers AUTHORIZED", () => {
    const tab = makeTab({
      paymentTransactions: [authorizedTxn("2026-09-03T10:00:00.000Z"), authorizedTxn("2026-09-03T12:30:00.000Z", { id: "captured", state: "CAPTURED" })],
    });
    const now = new Date("2026-09-03T13:00:00.000Z");
    expect(hoursAwaitingTip(tab, now)).toBeCloseTo(3, 5);
  });

  it("falls back to openedAt when there's no AUTHORIZED transaction at all", () => {
    const tab = makeTab({ openedAt: "2026-09-03T10:00:00.000Z", paymentTransactions: [] });
    const now = new Date("2026-09-03T14:00:00.000Z");
    expect(hoursAwaitingTip(tab, now)).toBeCloseTo(4, 5);
  });
});

describe("isStaleAwaitingTip", () => {
  it("is false just under the threshold, true at/over it", () => {
    const justUnder = makeTab({ paymentTransactions: [authorizedTxn("2026-09-02T13:01:00.000Z")] });
    const atThreshold = makeTab({ paymentTransactions: [authorizedTxn("2026-09-02T13:00:00.000Z")] });
    const now = new Date("2026-09-03T13:00:00.000Z"); // exactly STALE_AWAITING_TIP_HOURS (24h) later
    expect(STALE_AWAITING_TIP_HOURS).toBe(24);
    expect(isStaleAwaitingTip(justUnder, now)).toBe(false);
    expect(isStaleAwaitingTip(atThreshold, now)).toBe(true);
  });
});

describe("formatHoursAwaitingTip", () => {
  it("formats sub-hour durations in minutes", () => {
    expect(formatHoursAwaitingTip(0.5)).toBe("30m");
  });

  it("formats sub-day durations in hours", () => {
    expect(formatHoursAwaitingTip(3.25)).toBe("3.3h");
  });

  it("formats multi-day durations in days", () => {
    expect(formatHoursAwaitingTip(50)).toBe("2.1d");
  });
});
