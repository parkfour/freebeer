// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TableServiceApp from "./TableServiceApp";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Tab } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    getTaps: vi.fn(),
    getItems: vi.fn(),
    getTabs: vi.fn(),
    getTables: vi.fn(),
    createTab: vi.fn(),
    getFeatureFlags: vi.fn(),
  },
}));

vi.mock("../lib/socket", () => ({
  SOCKET_EVENTS: {
    TAP_VOLUME_CHANGED: "tap:volume_changed",
    TAB_STATUS_CHANGED: "tab:status_changed",
    ORDER_ITEM_ADDED: "order:item_added",
    FEATURE_FLAGS_UPDATED: "feature_flags_updated",
  },
  getSocket: () => ({ on: vi.fn(), off: vi.fn() }),
  joinStaffRoom: vi.fn(),
}));

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    tableNumber: 5,
    orderItems: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ taps: [], items: [], tabs: [], tables: [], selectedTabId: null, featureFlags: null });
  vi.mocked(api.getTaps).mockResolvedValue([]);
  vi.mocked(api.getItems).mockResolvedValue([]);
  vi.mocked(api.getTabs).mockResolvedValue([]);
  vi.mocked(api.getTables).mockResolvedValue([{ id: "table-a", tableNumber: 5 }]);
  vi.mocked(api.getFeatureFlags).mockResolvedValue({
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
  });
});

describe("TableServiceApp", () => {
  it("loads taps/items/tabs/tables on mount and shows the table grid", async () => {
    render(<TableServiceApp />);
    await waitFor(() => expect(screen.getByTestId("table-card-5")).toBeInTheDocument());
    expect(api.getTaps).toHaveBeenCalled();
    expect(api.getTables).toHaveBeenCalled();
  });

  it("navigates to a table's tab view after opening it, and back again", async () => {
    vi.mocked(api.createTab).mockResolvedValue(makeTab());
    const user = userEvent.setup();
    render(<TableServiceApp />);

    await screen.findByTestId("table-card-5");
    await user.click(screen.getByTestId("table-card-5"));

    await waitFor(() => expect(screen.getByTestId("table-back-button")).toBeInTheDocument());
    await user.click(screen.getByTestId("table-back-button"));

    await waitFor(() => expect(screen.getByTestId("table-card-5")).toBeInTheDocument());
  });

  it("shows a disabled notice instead of the table grid when tableServiceEnabled is false", async () => {
    vi.mocked(api.getFeatureFlags).mockResolvedValue({
      id: "global",
      tableServiceEnabled: false,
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
    });
    render(<TableServiceApp />);

    await waitFor(() => expect(screen.getByText("Table service is currently disabled.")).toBeInTheDocument());
    expect(screen.queryByTestId("table-card-5")).not.toBeInTheDocument();
  });
});
