// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TableTabView } from "./TableTabView";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import * as terminalSettings from "../lib/terminalSettings";
import type { PaymentTransaction, Tab, VenueFeatureFlags } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    addOrderItems: vi.fn(),
    updateTap: vi.fn(),
    updateItem: vi.fn(),
    preauthTab: vi.fn(),
    checkoutTab: vi.fn(),
    cashCheckoutTab: vi.fn(),
    startDualReceiptCheckout: vi.fn(),
    voidTab: vi.fn(),
    refundTransaction: vi.fn(),
  },
}));

vi.mock("../lib/terminalSettings", async () => {
  const actual = await vi.importActual<typeof terminalSettings>("../lib/terminalSettings");
  return { ...actual, getTerminalSettings: vi.fn(() => null) };
});

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    tableNumber: 5,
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

function capturedTransaction(overrides: Partial<PaymentTransaction> = {}): PaymentTransaction {
  return {
    id: "txn-1",
    tabId: "tab-1",
    providerId: "MOCK",
    state: "CAPTURED",
    amount: "7.56",
    tipAmount: "0",
    providerTransactionId: "mock_pi_1",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeFlags(overrides: Partial<VenueFeatureFlags> = {}): VenueFeatureFlags {
  return {
    id: "global",
    tableServiceEnabled: true,
    floorPlanEnabled: true,
    atTableOrderingEnabled: true,
    kitchenEnabled: true,
    kitchenTicketMode: "TABLET",
    kitchenPrinterIp: null,
    flightsEnabled: true,
    crowlersEnabled: true,
    growlersEnabled: true,
    halfPoursEnabled: true,
    quarterPoursEnabled: true,
    tabOpenPolicy: "NAME_ONLY",
    tabOpenPreauthAmount: "50.00",
    kioskCheckoutEnabled: true,
    tipTierLowPercent: 18,
    tipTierMediumPercent: 20,
    tipTierHighPercent: 25,
    signatureRetentionDays: 90,
    bottleDepositEnabled: false,
    bottleDepositAmount: "0.10",
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue(null);
  useStore.setState({
    activeCategory: "DRAFT",
    taps: [],
    items: [],
    selectedTabId: null,
    featureFlags: null,
    kioskCheckout: null,
  });
});

describe("TableTabView Bottle/Can Deposit", () => {
  it("appends a Deposit clause to the bill summary only when the venue has deposits enabled", () => {
    const tab = makeTab({
      orderItems: [
        ...makeTab().orderItems,
        {
          id: "oi-2",
          tabId: "tab-1",
          variantId: "v-can",
          price: "6.00",
          volumeOzDeducted: 0,
          createdAt: new Date().toISOString(),
          variant: {
            id: "v-can",
            itemId: "item-can",
            name: "12oz Can",
            price: "6.00",
            volumeOz: 12,
            associatedTapId: null,
            item: {
              id: "item-can",
              name: "Test Can",
              category: "CAN_BOTTLE",
              active: true,
              taxCategoryId: "tax-1",
              taxCategory: { id: "tax-1", name: "Standard", taxes: [{ id: "tax-0", name: "Sales tax", kind: "PERCENT" as const, amount: "0", compound: false, sortOrder: 0, active: true }], isDefault: true },
              variants: [],
            },
          },
        },
      ],
    });
    useStore.setState({ featureFlags: makeFlags({ bottleDepositEnabled: true, bottleDepositAmount: "0.10" }) });

    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    expect(screen.getByTestId("table-bill-summary")).toHaveTextContent("Subtotal $13.00 + Tax $0.56 + Deposit $0.10");
  });

  it("omits the Deposit clause when the venue has bottle deposits disabled", () => {
    const tab = makeTab();
    useStore.setState({ featureFlags: makeFlags({ bottleDepositEnabled: false }) });

    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    expect(screen.getByTestId("table-bill-summary")).not.toHaveTextContent("Deposit");
  });
});

describe("TableTabView", () => {
  it("shows draft taps (ActionGrid/TapButton) for Drafts, and a flat item list for other categories", async () => {
    useStore.setState({
      taps: [],
      items: [
        {
          id: "item-1",
          name: "Merch",
          category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001",
          active: true,
          variants: [{ id: "v-merch", itemId: "item-1", name: "Sticker", price: "3.00", volumeOz: null, associatedTapId: null }],
        },
      ],
    });
    const user = userEvent.setup();
    render(<TableTabView tab={makeTab()} tableNumber={5} onBack={vi.fn()} />);

    expect(screen.getByTestId("open-flight-builder")).toBeInTheDocument(); // ActionGrid's DRAFT branch
    expect(screen.queryByTestId("table-item-group-item-1")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("nav-category-MERCH"));

    expect(screen.queryByTestId("open-flight-builder")).not.toBeInTheDocument();
    expect(screen.getByTestId("table-item-group-item-1")).toBeInTheDocument();
  });

  it("selects this table's tab into the shared store so ActionGrid adds to it", () => {
    const tab = makeTab();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);
    expect(useStore.getState().selectedTabId).toBe("tab-1");
  });

  it("shows the table number and running total", () => {
    render(<TableTabView tab={makeTab()} tableNumber={5} onBack={vi.fn()} />);
    expect(screen.getByText("Table 5")).toBeInTheDocument();
    expect(screen.getByTestId("table-bill-footer")).toHaveTextContent("$7.56");
  });

  it("calls onBack when the back button is tapped", async () => {
    const onBack = vi.fn();
    const user = userEvent.setup();
    render(<TableTabView tab={makeTab()} tableNumber={5} onBack={onBack} />);
    await user.click(screen.getByTestId("table-back-button"));
    expect(onBack).toHaveBeenCalled();
  });

  it("defaults to Card tender; switching to Cash shows amount tendered and live change due", async () => {
    const user = userEvent.setup();
    render(<TableTabView tab={makeTab()} tableNumber={5} onBack={vi.fn()} />);

    expect(screen.getByTestId("table-tender-card")).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByTestId("table-tender-cash"));
    await user.type(screen.getByTestId("table-amount-tendered-input"), "10");
    await waitFor(() => expect(screen.getByTestId("table-change-due")).toHaveTextContent("$2.44"));
  });

  it("cash checkout calls api.cashCheckoutTab and updates the tab", async () => {
    const tab = makeTab();
    const paidTab = { ...tab, status: "PAID" as const, paymentTransactions: [capturedTransaction({ providerId: "CASH" })] };
    vi.mocked(api.cashCheckoutTab).mockResolvedValue({ tab: paidTab, transaction: capturedTransaction({ providerId: "CASH" }), changeDue: 2.44 });

    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);
    await user.click(screen.getByTestId("table-tender-cash"));
    await user.type(screen.getByTestId("table-amount-tendered-input"), "10");
    await user.click(screen.getByTestId("table-charge-button"));

    await waitFor(() => expect(api.cashCheckoutTab).toHaveBeenCalledWith("tab-1", 10, 0));
  });

  it("charges via card preauth then routes to the dual-receipt flow when Card tender is active and the kiosk isn't eligible", async () => {
    const tab = makeTab();
    vi.mocked(api.preauthTab).mockResolvedValue(capturedTransaction({ state: "AUTHORIZED" }));
    const parkedTab = { ...tab, status: "AWAITING_TIP" as const };
    vi.mocked(api.startDualReceiptCheckout).mockResolvedValue({ tab: parkedTab, print: [] });

    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);
    await user.click(screen.getByTestId("table-charge-button"));

    await waitFor(() => expect(api.preauthTab).toHaveBeenCalledWith("tab-1", 7.56, false));
    expect(api.startDualReceiptCheckout).toHaveBeenCalledWith("tab-1");
    expect(api.checkoutTab).not.toHaveBeenCalled();
  });

  it("skips preauth and routes straight to the dual-receipt flow when the venue's tab-opening policy is CARD_PREAUTH and a real AUTHORIZED hold already exists", async () => {
    useStore.setState({ featureFlags: makeFlags({ tabOpenPolicy: "CARD_PREAUTH" }) });
    const tab = makeTab({ paymentTransactions: [capturedTransaction({ id: "hold-1", state: "AUTHORIZED", amount: "50.00" })] });
    const parkedTab = { ...tab, status: "AWAITING_TIP" as const };
    vi.mocked(api.startDualReceiptCheckout).mockResolvedValue({ tab: parkedTab, print: [] });

    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);
    await user.click(screen.getByTestId("table-charge-button"));

    await waitFor(() => expect(api.startDualReceiptCheckout).toHaveBeenCalledWith("tab-1"));
    expect(api.preauthTab).not.toHaveBeenCalled();
  });

  it("routes to the checkout kiosk instead of capturing directly when this terminal is kiosk-eligible", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue({ touchCapable: true, pin: "4242" });
    const tab = makeTab();
    useStore.setState({ featureFlags: makeFlags({ kioskCheckoutEnabled: true }) });
    vi.mocked(api.preauthTab).mockResolvedValue(capturedTransaction({ state: "AUTHORIZED" }));
    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    expect(screen.getByTestId("kiosk-eligible-note")).toBeInTheDocument();
    expect(screen.queryByTestId("table-tip-18")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("table-charge-button"));

    await waitFor(() => expect(api.preauthTab).toHaveBeenCalled());
    expect(api.checkoutTab).not.toHaveBeenCalled();
    expect(useStore.getState().kioskCheckout).toEqual({ tabId: "tab-1", chargeableTotal: 7.56, subtotal: 7 });
  });

  it("does not route to the kiosk for Cash tender, even when this terminal is kiosk-eligible", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue({ touchCapable: true, pin: "4242" });
    const tab = makeTab();
    const paidTab = { ...tab, status: "PAID" as const, paymentTransactions: [capturedTransaction({ providerId: "CASH" })] };
    useStore.setState({ featureFlags: makeFlags({ kioskCheckoutEnabled: true }) });
    vi.mocked(api.cashCheckoutTab).mockResolvedValue({ tab: paidTab, transaction: capturedTransaction({ providerId: "CASH" }), changeDue: 2.44 });
    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    await user.click(screen.getByTestId("table-tender-cash"));
    expect(screen.queryByTestId("kiosk-eligible-note")).not.toBeInTheDocument();
    await user.type(screen.getByTestId("table-amount-tendered-input"), "10");
    await user.click(screen.getByTestId("table-charge-button"));

    await waitFor(() => expect(api.cashCheckoutTab).toHaveBeenCalled());
    expect(useStore.getState().kioskCheckout).toBeNull();
  });

  it("shows the dual-receipt note and hides tip tiers for non-kiosk Card tender; Cash still shows tip tiers", async () => {
    const tab = makeTab();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    expect(screen.getByTestId("dual-receipt-note")).toBeInTheDocument();
    expect(screen.queryByTestId("table-tip-18")).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByTestId("table-tender-cash"));
    expect(screen.queryByTestId("dual-receipt-note")).not.toBeInTheDocument();
    expect(screen.getByTestId("table-tip-18")).toBeInTheDocument();
  });

  it("voids the tab through the step-up modal", async () => {
    const tab = makeTab();
    vi.mocked(api.voidTab).mockResolvedValue({ ...tab, status: "CLOSED" });
    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    await user.click(screen.getByTestId("table-void-button"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.voidTab).toHaveBeenCalledWith("tab-1", { staffUsername: "manager1", staffPassword: "hunter2" }, false)
    );
  });

  it("shows a Void Tab button (but no charge UI) for an AWAITING_TIP tab, and voiding it works", async () => {
    const tab = makeTab({ status: "AWAITING_TIP" });
    vi.mocked(api.voidTab).mockResolvedValue({ ...tab, status: "CLOSED" });
    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    expect(screen.getByTestId("awaiting-tip-note")).toBeInTheDocument();
    expect(screen.getByTestId("table-void-button")).toBeInTheDocument();
    expect(screen.queryByTestId("table-charge-button")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("table-void-button"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.voidTab).toHaveBeenCalledWith("tab-1", { staffUsername: "manager1", staffPassword: "hunter2" }, false)
    );
  });

  it("lists a captured transaction to refund once the tab is PAID", async () => {
    const tab = makeTab({ status: "PAID", paymentTransactions: [capturedTransaction()] });
    vi.mocked(api.refundTransaction).mockResolvedValue(capturedTransaction({ state: "REFUNDED" }));
    const user = userEvent.setup();
    render(<TableTabView tab={tab} tableNumber={5} onBack={vi.fn()} />);

    await user.click(screen.getByTestId("table-refund-button-txn-1"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(api.refundTransaction).toHaveBeenCalled());
  });
});
