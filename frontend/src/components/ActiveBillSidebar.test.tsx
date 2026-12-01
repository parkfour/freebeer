// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActiveBillSidebar } from "./ActiveBillSidebar";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import * as terminalSettings from "../lib/terminalSettings";
import type { OrderItem, PaymentTransaction, Tab, VenueFeatureFlags } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    voidTab: vi.fn(),
    preauthTab: vi.fn(),
    checkoutTab: vi.fn(),
    startDualReceiptCheckout: vi.fn(),
    splitCheckoutCardShare: vi.fn(),
    splitCheckoutCashShare: vi.fn(),
    refundTransaction: vi.fn(),
    chargeLateTip: vi.fn(),
    cashCheckoutTab: vi.fn(),
  },
}));

vi.mock("../lib/terminalSettings", async () => {
  const actual = await vi.importActual<typeof terminalSettings>("../lib/terminalSettings");
  return { ...actual, getTerminalSettings: vi.fn(() => null) };
});

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Test Tab",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    orderItems: [],
    ...overrides,
  };
}

// A real (non-zero) tax category rate is required for every tax/total
// assertion in this file — an order item with no variant.item.taxCategory
// degrades to $0 tax (see billing.ts's computeTax doc comment) rather
// than throwing, which would otherwise silently break every "$7.56"-
// style assertion below without a clear error.
function orderItem(id: string, price: string, ratePercent = 8): OrderItem {
  return {
    id,
    tabId: "tab-1",
    variantId: "v-1",
    price,
    volumeOzDeducted: 16,
    createdAt: new Date().toISOString(),
    variant: {
      id: "v-1",
      itemId: "item-1",
      name: "16oz Pint",
      price,
      volumeOz: 16,
      associatedTapId: null,
      item: {
        id: "item-1",
        name: "Test Item",
        category: "DRAFT",
        active: true,
        taxCategoryId: "tax-1",
        taxCategory: { id: "tax-1", name: "Standard", isDefault: true, taxes: ratePercent ? [{ id: `tax-${ratePercent}`, name: "Sales tax", kind: "PERCENT" as const, amount: String(ratePercent), compound: false, sortOrder: 0, active: true }] : [] },
        variants: [],
      },
    },
  };
}

function canBottleOrderItem(id: string, price: string): OrderItem {
  return {
    id,
    tabId: "tab-1",
    variantId: "v-can",
    price,
    volumeOzDeducted: 0,
    createdAt: new Date().toISOString(),
    variant: {
      id: "v-can",
      itemId: "item-can",
      name: "12oz Can",
      price,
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
  };
}

function capturedTransaction(overrides: Partial<PaymentTransaction> = {}): PaymentTransaction {
  return {
    id: "txn-1",
    tabId: "tab-1",
    providerId: "MOCK",
    state: "CAPTURED",
    amount: "21.60",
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
  // clearAllMocks() resets call history but NOT a mockReturnValue set by
  // an earlier test — reset this one explicitly so kiosk-eligibility
  // doesn't leak between tests.
  vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue(null);
  useStore.setState({
    selectedTabId: null,
    tabs: [],
    featureFlags: null,
    kioskCheckout: null,
  });
});

describe("ActiveBillSidebar", () => {
  it("prompts to select a tab when none is selected", () => {
    render(<ActiveBillSidebar />);
    expect(screen.getByText(/select a tab/i)).toBeInTheDocument();
  });

  it("renders the subtotal, tax, and total for the selected tab's line items", () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "7.00"), orderItem("oi-2", "13.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    render(<ActiveBillSidebar />);

    // Subtotal: 7.00 + 13.00 = 20.00; Tax at 8% = 1.60; Total = 21.60
    expect(screen.getByTestId("bill-subtotal")).toHaveTextContent("$20.00");
    expect(screen.getByTestId("bill-tax-line")).toHaveTextContent("$1.60");
    expect(screen.getByTestId("bill-total")).toHaveTextContent("$21.60");
  });

  it("lists each tax the items' category charges on its own line, and totals them", () => {
    const item = orderItem("oi-1", "10.00");
    const taxes = [
      { id: "state", name: "State tax", kind: "PERCENT" as const, amount: "6.25", compound: false, sortOrder: 1, active: true },
      { id: "levy", name: "Liquor levy", kind: "FLAT_PER_ITEM" as const, amount: "0.50", compound: false, sortOrder: 2, active: true },
    ];
    item.variant!.item!.taxCategory = { id: "alcohol", name: "Alcohol", isDefault: false, taxes };
    const tab = makeTab({ orderItems: [item] });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    render(<ActiveBillSidebar />);

    const lines = screen.getAllByTestId("bill-tax-line").map((el) => el.textContent);
    expect(lines).toEqual(["State tax$0.63", "Liquor levy$0.50"]);
    expect(screen.getByTestId("bill-total")).toHaveTextContent("$11.13");
  });

  it("shows a Bottle/Can Deposit line only when the venue has deposits enabled, charged once per CAN_BOTTLE item", () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "7.00"), canBottleOrderItem("oi-2", "6.00")],
    });
    useStore.setState({
      selectedTabId: tab.id,
      tabs: [tab],
      featureFlags: makeFlags({ bottleDepositEnabled: true, bottleDepositAmount: "0.10" }),
    });

    render(<ActiveBillSidebar />);

    // Pint 7.00 @ 8% = 0.56 tax; can 6.00 @ 0% = 0 tax; deposit 0.10 (can only).
    expect(screen.getByTestId("bill-subtotal")).toHaveTextContent("$13.00");
    expect(screen.getByTestId("bill-tax-line")).toHaveTextContent("$0.56");
    expect(screen.getByTestId("bill-deposit")).toHaveTextContent("$0.10");
    expect(screen.getByTestId("bill-total")).toHaveTextContent("$13.66");
  });

  it("shows no deposit line at all when the venue has bottle deposits disabled, even with a CAN_BOTTLE item", () => {
    const tab = makeTab({ orderItems: [canBottleOrderItem("oi-1", "6.00")] });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab], featureFlags: makeFlags({ bottleDepositEnabled: false }) });

    render(<ActiveBillSidebar />);

    expect(screen.queryByTestId("bill-deposit")).not.toBeInTheDocument();
    expect(screen.getByTestId("bill-total")).toHaveTextContent("$6.00");
  });

  it("shows a zeroed bill when the tab has no order items yet", () => {
    const tab = makeTab({ orderItems: [] });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    render(<ActiveBillSidebar />);

    expect(screen.getByTestId("bill-subtotal")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("bill-tax")).toHaveTextContent("$0.00");
    expect(screen.getByTestId("bill-total")).toHaveTextContent("$0.00");
    expect(screen.getByText(/no items yet/i)).toBeInTheDocument();
  });

  it("disables Void Tab and Charge once the tab is no longer OPEN", () => {
    const tab = makeTab({ status: "PAID" });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    render(<ActiveBillSidebar />);

    expect(screen.getByTestId("void-tab-button")).toBeDisabled();
    expect(screen.getByTestId("charge-button")).toBeDisabled();
  });

  it("keeps Void Tab enabled (but Charge disabled) for an AWAITING_TIP tab, and shows why", async () => {
    const tab = makeTab({ status: "AWAITING_TIP" });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const voided = { ...tab, status: "CLOSED" as const, closedAt: new Date().toISOString() };
    vi.mocked(api.voidTab).mockResolvedValue(voided);

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);

    expect(screen.getByTestId("awaiting-tip-note")).toBeInTheDocument();
    expect(screen.getByTestId("void-tab-button")).toBeEnabled();
    expect(screen.getByTestId("charge-button")).toBeDisabled();
    expect(screen.getByTestId("restore-volume-checkbox")).toBeInTheDocument();

    await user.click(screen.getByTestId("void-tab-button"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(api.voidTab).toHaveBeenCalledWith("tab-1", { staffUsername: "manager1", staffPassword: "hunter2" }, false));
  });

  it("voids a tab through the step-up modal, passing the restoreVolume checkbox state", async () => {
    const tab = makeTab();
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const voided = { ...tab, status: "CLOSED" as const, closedAt: new Date().toISOString() };
    vi.mocked(api.voidTab).mockResolvedValue(voided);

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);

    await user.click(screen.getByTestId("restore-volume-checkbox"));
    await user.click(screen.getByTestId("void-tab-button"));

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.voidTab).toHaveBeenCalledWith(
        "tab-1",
        { staffUsername: "manager1", staffPassword: "hunter2" },
        true
      )
    );
    await waitFor(() => expect(screen.getByText("CLOSED")).toBeInTheDocument());
  });

  it("charges via preauth (the real payment engine, not a shortcut) then routes to the dual-receipt flow", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "7.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    vi.mocked(api.preauthTab).mockResolvedValue(capturedTransaction({ state: "AUTHORIZED" }));
    const parkedTab = { ...tab, status: "AWAITING_TIP" as const };
    vi.mocked(api.startDualReceiptCheckout).mockResolvedValue({ tab: parkedTab, print: [] });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.preauthTab).toHaveBeenCalledWith("tab-1", 7.56, false));
    expect(api.startDualReceiptCheckout).toHaveBeenCalledWith("tab-1");
    expect(api.checkoutTab).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText("AWAITING_TIP")).toBeInTheDocument());
  });

  it("routes to the checkout kiosk instead of capturing directly when this terminal is kiosk-eligible", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue({ touchCapable: true, pin: "4242" });
    const tab = makeTab();
    useStore.setState({ selectedTabId: tab.id, tabs: [tab], featureFlags: makeFlags({ kioskCheckoutEnabled: true }) });
    vi.mocked(api.preauthTab).mockResolvedValue(capturedTransaction({ state: "AUTHORIZED" }));

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    expect(screen.getByTestId("kiosk-eligible-note")).toBeInTheDocument();
    expect(screen.queryByTestId("tip-18")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.preauthTab).toHaveBeenCalled());
    expect(api.checkoutTab).not.toHaveBeenCalled();
    expect(useStore.getState().kioskCheckout).toEqual({ tabId: "tab-1", chargeableTotal: 0, subtotal: 0 });
  });

  it("shows the dual-receipt note and hides tip tiers for non-kiosk Card tender; Cash still shows tip tiers", async () => {
    const tab = makeTab();
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const user = userEvent.setup();
    render(<ActiveBillSidebar />);

    expect(screen.getByTestId("dual-receipt-note")).toBeInTheDocument();
    expect(screen.queryByTestId("tip-18")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("tender-cash"));
    expect(screen.queryByTestId("dual-receipt-note")).not.toBeInTheDocument();
    expect(screen.getByTestId("tip-18")).toBeInTheDocument();
  });

  it("does not route to the kiosk for Cash tender, even when this terminal is kiosk-eligible", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue({ touchCapable: true, pin: "4242" });
    const tab = makeTab();
    useStore.setState({ selectedTabId: tab.id, tabs: [tab], featureFlags: makeFlags({ kioskCheckoutEnabled: true }) });
    vi.mocked(api.cashCheckoutTab).mockResolvedValue({
      tab: { ...tab, status: "PAID" },
      transaction: capturedTransaction({ providerId: "CASH" }),
      changeDue: 0,
    });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("tender-cash"));
    expect(screen.queryByTestId("kiosk-eligible-note")).not.toBeInTheDocument();
    await user.type(screen.getByTestId("amount-tendered-input"), "0");
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.cashCheckoutTab).toHaveBeenCalled());
    expect(useStore.getState().kioskCheckout).toBeNull();
  });

  it("skips preauth and routes straight to the dual-receipt flow when the venue's tab-opening policy is CARD_PREAUTH and a real AUTHORIZED hold already exists", async () => {
    const tab = makeTab({
      paymentTransactions: [capturedTransaction({ id: "hold-1", state: "AUTHORIZED", amount: "50.00" })],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab], featureFlags: makeFlags({ tabOpenPolicy: "CARD_PREAUTH" }) });
    const parkedTab = { ...tab, status: "AWAITING_TIP" as const };
    vi.mocked(api.startDualReceiptCheckout).mockResolvedValue({ tab: parkedTab, print: [] });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.startDualReceiptCheckout).toHaveBeenCalledWith("tab-1"));
    expect(api.preauthTab).not.toHaveBeenCalled();
  });

  it("a CARD_FOR_ID identity-only AUTHORIZED hold does NOT count as a real hold — preauth still runs at checkout (policy-based, not amount-based: real processors reject a literal $0 auth, so CARD_FOR_ID's hold is a small nonzero amount too)", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "7.00")],
      paymentTransactions: [capturedTransaction({ id: "id-hold", state: "AUTHORIZED", amount: "1.00" })],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab], featureFlags: makeFlags({ tabOpenPolicy: "CARD_FOR_ID" }) });
    vi.mocked(api.preauthTab).mockResolvedValue(capturedTransaction({ state: "AUTHORIZED" }));
    const parkedTab = { ...tab, status: "AWAITING_TIP" as const };
    vi.mocked(api.startDualReceiptCheckout).mockResolvedValue({ tab: parkedTab, print: [] });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.preauthTab).toHaveBeenCalledWith("tab-1", 7.56, false));
  });

  it("defaults to Card tender and hides the amount-tendered input", () => {
    const tab = makeTab();
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    render(<ActiveBillSidebar />);

    expect(screen.getByTestId("tender-card")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("amount-tendered-input")).not.toBeInTheDocument();
    expect(screen.getByTestId("charge-button")).toHaveTextContent(/^Charge \$\d+\.\d{2}$/);
  });

  it("switching to Cash tender shows an amount-tendered input and computes change due live", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "7.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const user = userEvent.setup();
    render(<ActiveBillSidebar />);

    await user.click(screen.getByTestId("tender-cash"));
    // The total rides on the button, as on Square's register.
    expect(screen.getByTestId("charge-button")).toHaveTextContent("Cash $7.56");

    await user.type(screen.getByTestId("amount-tendered-input"), "10");
    // subtotal 7.00 + tax 0.56 = 7.56 due; tendered 10 -> change 2.44
    await waitFor(() => expect(screen.getByTestId("change-due")).toHaveTextContent("$2.44"));
  });

  it("cash checkout calls api.cashCheckoutTab and updates the tab, without ever calling preauthTab/checkoutTab", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "7.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const paidTab = { ...tab, status: "PAID" as const, paymentTransactions: [capturedTransaction({ providerId: "CASH" })] };
    vi.mocked(api.cashCheckoutTab).mockResolvedValue({ tab: paidTab, transaction: capturedTransaction({ providerId: "CASH" }), changeDue: 2.44 });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("tender-cash"));
    await user.type(screen.getByTestId("amount-tendered-input"), "10");
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.cashCheckoutTab).toHaveBeenCalledWith("tab-1", 10, 0));
    expect(api.preauthTab).not.toHaveBeenCalled();
    expect(api.checkoutTab).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText("PAID")).toBeInTheDocument());
  });

  it("shows an error and does not call the API when amount tendered is less than the total", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "7.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("tender-cash"));
    await user.type(screen.getByTestId("amount-tendered-input"), "1");
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(screen.getByText(/must cover the total/)).toBeInTheDocument());
    expect(api.cashCheckoutTab).not.toHaveBeenCalled();
  });

  it("charges a Cash tab with a percent tip selected", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "10.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const paidTab = { ...tab, status: "PAID" as const, paymentTransactions: [capturedTransaction({ providerId: "CASH" })] };
    vi.mocked(api.cashCheckoutTab).mockResolvedValue({ tab: paidTab, transaction: capturedTransaction({ providerId: "CASH" }), changeDue: 0 });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("tender-cash"));

    // subtotal 10.00, tax 0.80 (8%) -> total 10.80; 20% tip on the subtotal is 2.00
    await user.click(screen.getByTestId("tip-20"));
    expect(screen.getByTestId("bill-tip")).toHaveTextContent("$2.00");
    expect(screen.getByTestId("bill-total")).toHaveTextContent("$12.80");

    await user.type(screen.getByTestId("amount-tendered-input"), "12.80");
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.cashCheckoutTab).toHaveBeenCalledWith("tab-1", 12.8, 2));
  });

  it("charges a Cash tab with a custom tip amount", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "10.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const paidTab = { ...tab, status: "PAID" as const, paymentTransactions: [capturedTransaction({ providerId: "CASH" })] };
    vi.mocked(api.cashCheckoutTab).mockResolvedValue({ tab: paidTab, transaction: capturedTransaction({ providerId: "CASH" }), changeDue: 0 });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("tender-cash"));

    await user.type(screen.getByTestId("tip-custom-input"), "3");
    await user.type(screen.getByTestId("amount-tendered-input"), "13.80");
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.cashCheckoutTab).toHaveBeenCalledWith("tab-1", 13.8, 3));
  });

  it("threads the save-card consent checkbox through to preauthTab", async () => {
    const tab = makeTab();
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    vi.mocked(api.preauthTab).mockResolvedValue(capturedTransaction({ state: "AUTHORIZED" }));
    const parkedTab = { ...tab, status: "AWAITING_TIP" as const };
    vi.mocked(api.startDualReceiptCheckout).mockResolvedValue({ tab: parkedTab, print: [] });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);

    await user.click(screen.getByTestId("save-card-checkbox"));
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(api.preauthTab).toHaveBeenCalledWith("tab-1", 0, true));
  });

  it("shows a charge error inline without crashing when preauth is declined", async () => {
    const tab = makeTab();
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    vi.mocked(api.preauthTab).mockRejectedValue(new Error("Card declined."));

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("charge-button"));

    await waitFor(() => expect(screen.getByText("Card declined.")).toBeInTheDocument());
    expect(api.checkoutTab).not.toHaveBeenCalled();
  });

  it("clicking a split-bill amount mounts the per-share stepper instead of charging directly", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "20.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("split-bill-2"));

    expect(api.splitCheckoutCardShare).not.toHaveBeenCalled();
    expect(screen.getByTestId("split-checkout-stepper")).toBeInTheDocument();
    expect(screen.getByTestId("split-share-heading")).toHaveTextContent("Share 1 of 2 — $10.80");
  });

  it("settles a 2-way split share by share, mixing card and cash, and clears the stepper once both settle", async () => {
    const tab = makeTab({
      orderItems: [orderItem("oi-1", "20.00")],
    });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const paidTab = { ...tab, status: "PAID" as const };
    vi.mocked(api.splitCheckoutCardShare).mockResolvedValue({
      tab,
      transaction: { id: "t1", tabId: tab.id, providerId: "MOCK", state: "CAPTURED", amount: "10.80", tipAmount: "0", providerTransactionId: "p1", createdAt: new Date().toISOString() },
    });
    vi.mocked(api.splitCheckoutCashShare).mockResolvedValue({
      tab: paidTab,
      transaction: { id: "t2", tabId: tab.id, providerId: "CASH", state: "CAPTURED", amount: "10.80", tipAmount: "0", providerTransactionId: "p2", createdAt: new Date().toISOString() },
      changeDue: 1.2,
    });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);
    await user.click(screen.getByTestId("split-bill-2"));

    // Share 1 of 2, default tender Card.
    await user.click(screen.getByTestId("split-settle-share-button"));
    await waitFor(() => expect(api.splitCheckoutCardShare).toHaveBeenCalledWith("tab-1", 21.6, 2, 0, 0, expect.any(String)));

    // Share 2 of 2, switch to Cash.
    await waitFor(() => expect(screen.getByTestId("split-share-heading")).toHaveTextContent("Share 2 of 2"));
    await user.click(screen.getByTestId("split-tender-cash"));
    await user.type(screen.getByTestId("split-amount-tendered-input"), "12");
    await user.click(screen.getByTestId("split-settle-share-button"));

    await waitFor(() => expect(api.splitCheckoutCashShare).toHaveBeenCalledWith("tab-1", 21.6, 2, 1, 0, 12, expect.any(String)));
    await waitFor(() => expect(screen.queryByTestId("split-checkout-stepper")).not.toBeInTheDocument());
  });

  it("lists a captured transaction to refund once the tab is PAID, and hides it after a successful refund", async () => {
    const txn = capturedTransaction();
    const tab = makeTab({ status: "PAID", paymentTransactions: [txn] });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    vi.mocked(api.refundTransaction).mockResolvedValue({ ...txn, state: "REFUNDED" });

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);

    const refundButton = screen.getByTestId(`refund-button-${txn.id}`);
    expect(refundButton).toHaveTextContent("$21.60");

    await user.click(refundButton);
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.refundTransaction).toHaveBeenCalledWith("tab-1", txn.id, {
        staffUsername: "manager1",
        staffPassword: "hunter2",
      })
    );
    await waitFor(() => expect(screen.queryByTestId(`refund-button-${txn.id}`)).not.toBeInTheDocument());
  });

  it("does not show an Add Tip section for a transaction with no saved card", () => {
    const txn = capturedTransaction(); // no providerCustomerId/savedPaymentMethodId
    const tab = makeTab({ status: "PAID", paymentTransactions: [txn] });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    render(<ActiveBillSidebar />);

    expect(screen.queryByTestId(`add-tip-button-${txn.id}`)).not.toBeInTheDocument();
  });

  it("charges a late tip against a transaction that saved a card, through the step-up modal", async () => {
    const txn = capturedTransaction({ providerCustomerId: "cus_1", savedPaymentMethodId: "pm_1" });
    const tab = makeTab({ status: "PAID", paymentTransactions: [txn] });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });
    const lateTip = { ...txn, id: "txn-late-tip", parentTransactionId: txn.id, tipAmount: "2.00" };
    vi.mocked(api.chargeLateTip).mockResolvedValue(lateTip);

    const user = userEvent.setup();
    render(<ActiveBillSidebar />);

    await user.type(screen.getByTestId(`late-tip-amount-${txn.id}`), "2");
    await user.click(screen.getByTestId(`add-tip-button-${txn.id}`));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.chargeLateTip).toHaveBeenCalledWith("tab-1", txn.id, 2, {
        staffUsername: "manager1",
        staffPassword: "hunter2",
      })
    );
  });

  it("does not show a refund section for a PAID tab with no captured transactions", () => {
    const tab = makeTab({ status: "PAID", paymentTransactions: [] });
    useStore.setState({ selectedTabId: tab.id, tabs: [tab] });

    render(<ActiveBillSidebar />);

    expect(screen.queryByText("Refund")).not.toBeInTheDocument();
  });
});
