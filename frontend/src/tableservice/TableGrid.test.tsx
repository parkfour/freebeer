// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TableGrid } from "./TableGrid";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Tab } from "../types";

vi.mock("../lib/api", () => ({
  api: { createTab: vi.fn() },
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
  useStore.setState({
    tables: [
      { id: "table-a", tableNumber: 5 },
      { id: "table-b", tableNumber: 7 },
    ],
    tabs: [],
  });
});

describe("TableGrid", () => {
  it("shows every table as Open when nothing is occupied", () => {
    render(<TableGrid onSelectTable={vi.fn()} />);
    expect(screen.getByTestId("table-card-5")).toHaveTextContent("Open");
    expect(screen.getByTestId("table-card-7")).toHaveTextContent("Open");
  });

  it("shows an occupied table's running total and status", () => {
    useStore.setState({
      tabs: [
        makeTab({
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
                  name: "House IPA",
                  category: "DRAFT",
                  active: true,
                  taxCategoryId: "tax-1",
                  taxCategory: { id: "tax-1", name: "Standard", taxes: [{ id: "tax-8", name: "Sales tax", kind: "PERCENT" as const, amount: "8", compound: false, sortOrder: 0, active: true }], isDefault: true },
                  variants: [],
                },
              },
            },
          ],
        }),
      ],
    });
    render(<TableGrid onSelectTable={vi.fn()} />);
    const card = screen.getByTestId("table-card-5");
    expect(card).toHaveTextContent("Occupied");
    expect(card).toHaveTextContent("$7.56"); // 7.00 + 8% tax
  });

  it("tapping an occupied table just navigates, without creating a new tab", async () => {
    useStore.setState({ tabs: [makeTab()] });
    const onSelectTable = vi.fn();
    const user = userEvent.setup();
    render(<TableGrid onSelectTable={onSelectTable} />);

    await user.click(screen.getByTestId("table-card-5"));
    expect(onSelectTable).toHaveBeenCalledWith(5);
    expect(api.createTab).not.toHaveBeenCalled();
  });

  it("tapping an empty table opens a tab against it and navigates", async () => {
    vi.mocked(api.createTab).mockResolvedValue(makeTab({ id: "new-tab", tabName: "Table 7", tableNumber: 7 }));
    const onSelectTable = vi.fn();
    const user = userEvent.setup();
    render(<TableGrid onSelectTable={onSelectTable} />);

    await user.click(screen.getByTestId("table-card-7"));

    await waitFor(() => expect(api.createTab).toHaveBeenCalledWith("Table 7", undefined, 7));
    expect(onSelectTable).toHaveBeenCalledWith(7);
    expect(useStore.getState().tabs.some((t) => t.id === "new-tab")).toBe(true);
  });

  it("shows an inline error and does not navigate if opening the tab fails", async () => {
    vi.mocked(api.createTab).mockRejectedValue(new Error("Table 7 already has an open tab."));
    const onSelectTable = vi.fn();
    const user = userEvent.setup();
    render(<TableGrid onSelectTable={onSelectTable} />);

    await user.click(screen.getByTestId("table-card-7"));

    await waitFor(() => expect(screen.getByText("Table 7 already has an open tab.")).toBeInTheDocument());
    expect(onSelectTable).not.toHaveBeenCalled();
  });
});
