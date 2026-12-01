// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SplitCheckoutStepper } from "./SplitCheckoutStepper";
import { api } from "../lib/api";
import type { Tab, PaymentTransaction } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    splitCheckoutCardShare: vi.fn(),
    splitCheckoutCashShare: vi.fn(),
  },
}));

function makeTab(): Tab {
  return {
    id: "tab-1",
    tabName: "Test Tab",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    orderItems: [],
  };
}

function capturedTransaction(overrides: Partial<PaymentTransaction> = {}): PaymentTransaction {
  return {
    id: "txn-1",
    tabId: "tab-1",
    providerId: "MOCK",
    state: "CAPTURED",
    amount: "10.00",
    tipAmount: "0",
    providerTransactionId: "p1",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("SplitCheckoutStepper", () => {
  it("settles an all-card 2-way split, reusing one Idempotency-Key across both shares", async () => {
    const tab = makeTab();
    const onSettled = vi.fn();
    const onDone = vi.fn();
    vi.mocked(api.splitCheckoutCardShare).mockResolvedValue({ tab, transaction: capturedTransaction() });

    const user = userEvent.setup();
    render(<SplitCheckoutStepper tab={tab} shareCount={2} chargeableTotal={10} onSettled={onSettled} onDone={onDone} />);

    expect(screen.getByTestId("split-share-heading")).toHaveTextContent("Share 1 of 2 — $5.00");
    await user.click(screen.getByTestId("split-settle-share-button"));

    await waitFor(() => expect(screen.getByTestId("split-share-heading")).toHaveTextContent("Share 2 of 2 — $5.00"));
    await user.click(screen.getByTestId("split-settle-share-button"));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onSettled).toHaveBeenCalledTimes(2);

    const [firstCall, secondCall] = vi.mocked(api.splitCheckoutCardShare).mock.calls;
    expect(firstCall).toEqual(["tab-1", 10, 2, 0, 0, secondCall[5]]); // same idempotency key, index arg 0
    expect(secondCall).toEqual(["tab-1", 10, 2, 1, 0, secondCall[5]]);
  });

  it("settles a mixed 3-way split (cash, card, cash)", async () => {
    const tab = makeTab();
    const onSettled = vi.fn();
    const onDone = vi.fn();
    vi.mocked(api.splitCheckoutCashShare).mockResolvedValue({ tab, transaction: capturedTransaction({ providerId: "CASH" }), changeDue: 0 });
    vi.mocked(api.splitCheckoutCardShare).mockResolvedValue({ tab, transaction: capturedTransaction() });

    const user = userEvent.setup();
    render(<SplitCheckoutStepper tab={tab} shareCount={3} chargeableTotal={9} onSettled={onSettled} onDone={onDone} />);

    // Share 1: cash.
    await user.click(screen.getByTestId("split-tender-cash"));
    await user.type(screen.getByTestId("split-amount-tendered-input"), "3");
    await user.click(screen.getByTestId("split-settle-share-button"));

    // Share 2: card (default tender resets each share).
    await waitFor(() => expect(screen.getByTestId("split-share-heading")).toHaveTextContent("Share 2 of 3"));
    expect(screen.getByTestId("split-tender-card")).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByTestId("split-settle-share-button"));

    // Share 3: cash again.
    await waitFor(() => expect(screen.getByTestId("split-share-heading")).toHaveTextContent("Share 3 of 3"));
    await user.click(screen.getByTestId("split-tender-cash"));
    await user.type(screen.getByTestId("split-amount-tendered-input"), "3");
    await user.click(screen.getByTestId("split-settle-share-button"));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(api.splitCheckoutCashShare).toHaveBeenCalledTimes(2);
    expect(api.splitCheckoutCardShare).toHaveBeenCalledTimes(1);
  });

  it("shows a decline inline, doesn't advance, and retries with a bumped retryAttempt", async () => {
    const tab = makeTab();
    const onSettled = vi.fn();
    const onDone = vi.fn();
    vi.mocked(api.splitCheckoutCardShare)
      .mockResolvedValueOnce({ tab, transaction: capturedTransaction({ state: "FAILED", declineReason: "Card declined" }) })
      .mockResolvedValueOnce({ tab, transaction: capturedTransaction() });

    const user = userEvent.setup();
    render(<SplitCheckoutStepper tab={tab} shareCount={1} chargeableTotal={10} onSettled={onSettled} onDone={onDone} />);

    await user.click(screen.getByTestId("split-settle-share-button"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Card declined"));
    expect(screen.getByTestId("split-share-heading")).toHaveTextContent("Share 1 of 1"); // did not advance
    expect(onSettled).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("split-settle-share-button"));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));

    const [firstCall, secondCall] = vi.mocked(api.splitCheckoutCardShare).mock.calls;
    expect(firstCall[4]).toBe(0); // retryAttempt
    expect(secondCall[4]).toBe(1);
  });

  it("blocks an insufficient cash tender client-side with no API call", async () => {
    const tab = makeTab();
    const onSettled = vi.fn();
    const onDone = vi.fn();

    const user = userEvent.setup();
    render(<SplitCheckoutStepper tab={tab} shareCount={1} chargeableTotal={10} onSettled={onSettled} onDone={onDone} />);

    await user.click(screen.getByTestId("split-tender-cash"));
    await user.type(screen.getByTestId("split-amount-tendered-input"), "5");
    await user.click(screen.getByTestId("split-settle-share-button"));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("must cover this share"));
    expect(api.splitCheckoutCashShare).not.toHaveBeenCalled();
  });

  it("Cancel calls onDone immediately with no further API calls", async () => {
    const tab = makeTab();
    const onSettled = vi.fn();
    const onDone = vi.fn();

    const user = userEvent.setup();
    render(<SplitCheckoutStepper tab={tab} shareCount={2} chargeableTotal={10} onSettled={onSettled} onDone={onDone} />);
    await user.click(screen.getByTestId("split-cancel-button"));

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(api.splitCheckoutCardShare).not.toHaveBeenCalled();
    expect(api.splitCheckoutCashShare).not.toHaveBeenCalled();
  });
});
