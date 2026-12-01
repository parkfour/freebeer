// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettleCardTipsModal } from "./SettleCardTipsModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { PaymentTransaction, Tab } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    listAwaitingTipTabs: vi.fn(),
    settleWrittenTip: vi.fn(),
  },
}));

function awaitingTipTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "AWAITING_TIP",
    openedAt: new Date().toISOString(),
    closedAt: null,
    // Needs a real (non-zero) tax category rate — an order item with no
    // variant.item.taxCategory degrades to $0 tax (see billing.ts's
    // computeTax doc comment) rather than throwing.
    orderItems: [
      {
        id: "oi-1",
        tabId: "tab-1",
        variantId: "v-1",
        price: "7.00",
        volumeOzDeducted: 16,
        createdAt: new Date().toISOString(),
        variant: {
          id: "v-1",
          itemId: "item-1",
          name: "16oz Pint",
          price: "7.00",
          volumeOz: 16,
          associatedTapId: null,
          item: {
            id: "item-1",
            name: "Test Item",
            category: "DRAFT",
            active: true,
            taxCategoryId: "tax-1",
            taxCategory: { id: "tax-1", name: "Standard", taxes: [{ id: "tax-8", name: "Sales tax", kind: "PERCENT" as const, amount: "8", compound: false, sortOrder: 0, active: true }], isDefault: true },
            variants: [],
          },
        },
      },
    ],
    ...overrides,
  };
}

function authorizedAt(createdAt: string): PaymentTransaction {
  return {
    id: "txn-1",
    tabId: "tab-1",
    providerId: "MOCK",
    state: "AUTHORIZED",
    amount: "7.56",
    tipAmount: "0",
    providerTransactionId: "mock_pi_1",
    createdAt,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listAwaitingTipTabs).mockResolvedValue([]);
  useStore.setState({ settleCardTipsOpen: true, cashDrawerPanelOpen: false, currentCashDrawerSession: null });
});

describe("SettleCardTipsModal", () => {
  it("does not render when closed", () => {
    useStore.setState({ settleCardTipsOpen: false });
    render(<SettleCardTipsModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is reachable with no cash-drawer session open at all — settlement is not gated on the till", async () => {
    vi.mocked(api.listAwaitingTipTabs).mockResolvedValue([awaitingTipTab()]);
    useStore.setState({ currentCashDrawerSession: null });
    render(<SettleCardTipsModal />);

    await waitFor(() => expect(screen.getByTestId("pending-tip-row-tab-1")).toBeInTheDocument());
  });

  it("shows an empty state when nothing is pending", async () => {
    render(<SettleCardTipsModal />);
    await waitFor(() => expect(screen.getByTestId("settle-card-tips-empty")).toBeInTheDocument());
  });

  it("lists pending tabs with their base total and order number", async () => {
    vi.mocked(api.listAwaitingTipTabs).mockResolvedValue([awaitingTipTab()]);
    render(<SettleCardTipsModal />);

    await waitFor(() => expect(screen.getByTestId("pending-tip-row-tab-1")).toBeInTheDocument());
    expect(screen.getByTestId("pending-tip-row-tab-1")).toHaveTextContent("Table 5");
    expect(screen.getByTestId("pending-tip-row-tab-1")).toHaveTextContent("$7.56");
  });

  it("settling a pending tip calls the API and removes it from the list", async () => {
    vi.mocked(api.listAwaitingTipTabs).mockResolvedValueOnce([awaitingTipTab()]).mockResolvedValueOnce([]);
    vi.mocked(api.settleWrittenTip).mockResolvedValue({ tab: { ...awaitingTipTab(), status: "PAID" } });
    const user = userEvent.setup();
    render(<SettleCardTipsModal />);

    await waitFor(() => expect(screen.getByTestId("pending-tip-row-tab-1")).toBeInTheDocument());
    await user.type(screen.getByTestId("pending-tip-input-tab-1"), "2");
    await user.click(screen.getByTestId("pending-tip-settle-tab-1"));

    await waitFor(() => expect(api.settleWrittenTip).toHaveBeenCalledWith("tab-1", 2));
    await waitFor(() => expect(screen.getByTestId("settle-card-tips-empty")).toBeInTheDocument());
  });

  it("shows an inline error and does not remove the row when settling fails", async () => {
    vi.mocked(api.listAwaitingTipTabs).mockResolvedValue([awaitingTipTab()]);
    vi.mocked(api.settleWrittenTip).mockRejectedValue(new Error("Card capture failed."));
    const user = userEvent.setup();
    render(<SettleCardTipsModal />);

    await waitFor(() => expect(screen.getByTestId("pending-tip-row-tab-1")).toBeInTheDocument());
    await user.type(screen.getByTestId("pending-tip-input-tab-1"), "2");
    await user.click(screen.getByTestId("pending-tip-settle-tab-1"));

    await waitFor(() => expect(screen.getByText("Card capture failed.")).toBeInTheDocument());
    expect(screen.getByTestId("pending-tip-row-tab-1")).toBeInTheDocument();
  });

  it("shows how long a tab has been waiting, and flags a stale (>=24h) one", async () => {
    const stale = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(); // 30h ago
    vi.mocked(api.listAwaitingTipTabs).mockResolvedValue([awaitingTipTab({ paymentTransactions: [authorizedAt(stale)] })]);
    render(<SettleCardTipsModal />);

    await waitFor(() => expect(screen.getByTestId("pending-tip-age-tab-1")).toBeInTheDocument());
    expect(screen.getByTestId("pending-tip-age-tab-1")).toHaveTextContent("1.3d");
    expect(screen.getByTestId("pending-tip-age-tab-1")).toHaveTextContent("settle soon");
  });

  it("does not flag a recent tab as stale", async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1h ago
    vi.mocked(api.listAwaitingTipTabs).mockResolvedValue([awaitingTipTab({ paymentTransactions: [authorizedAt(recent)] })]);
    render(<SettleCardTipsModal />);

    await waitFor(() => expect(screen.getByTestId("pending-tip-age-tab-1")).toBeInTheDocument());
    expect(screen.getByTestId("pending-tip-age-tab-1")).toHaveTextContent("1.0h");
    expect(screen.getByTestId("pending-tip-age-tab-1")).not.toHaveTextContent("settle soon");
  });

  it("sorts the oldest (most stale) tab first", async () => {
    const older = new Date(Date.now() - 10 * 60 * 60 * 1000).toISOString();
    const newer = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString();
    vi.mocked(api.listAwaitingTipTabs).mockResolvedValue([
      awaitingTipTab({ id: "tab-new", tabName: "Newer", paymentTransactions: [{ ...authorizedAt(newer), tabId: "tab-new" }] }),
      awaitingTipTab({ id: "tab-old", tabName: "Older", paymentTransactions: [{ ...authorizedAt(older), tabId: "tab-old" }] }),
    ]);
    render(<SettleCardTipsModal />);

    await waitFor(() => expect(screen.getByTestId("pending-tip-row-tab-old")).toBeInTheDocument());
    const rows = screen.getAllByTestId(/^pending-tip-row-/);
    expect(rows[0]).toHaveTextContent("Older");
    expect(rows[1]).toHaveTextContent("Newer");
  });
});
