// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TableItemList } from "./TableItemList";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Item } from "../types";

vi.mock("../lib/api", () => ({
  api: { addOrderItems: vi.fn() },
}));

const merchItem: Item = {
  id: "item-1",
  name: "Merch",
  category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001",
  active: true,
  description: "Take home a piece of the taproom.",
  internalNotes: "Only 3 hats left in stock.",
  variants: [
    { id: "variant-glass", itemId: "item-1", name: "Pint Glass", price: "12.00", volumeOz: null, associatedTapId: null },
    { id: "variant-hat", itemId: "item-1", name: "Snapback Hat", price: "18.00", volumeOz: null, associatedTapId: null },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ activeCategory: "MERCH", items: [merchItem], selectedTabId: "tab-1" });
});

describe("TableItemList", () => {
  it("renders a flat list of variant rows under a plain item label, not a bordered card", () => {
    render(<TableItemList />);
    const group = screen.getByTestId("table-item-group-item-1");
    // No card chrome — just a bottom divider, no box shadow/rounded corners/fill.
    expect(group.className).not.toMatch(/shadow|rounded|bg-\[/);
    expect(screen.getByText("Merch")).toBeInTheDocument();
    expect(screen.getByTestId("table-item-variant-variant-glass")).toHaveTextContent("$12.00");
    expect(screen.getByTestId("table-item-variant-variant-hat")).toHaveTextContent("$18.00");
  });

  it("shows the item's description and internal notes", () => {
    render(<TableItemList />);
    expect(screen.getByText("Take home a piece of the taproom.")).toBeInTheDocument();
    expect(screen.getByTestId("table-item-group-item-1-internal-notes")).toHaveTextContent("Only 3 hats left in stock.");
  });

  it("tapping a variant adds it to the selected tab", async () => {
    vi.mocked(api.addOrderItems).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<TableItemList />);

    await user.click(screen.getByTestId("table-item-variant-variant-glass"));
    await waitFor(() => expect(api.addOrderItems).toHaveBeenCalledWith("tab-1", ["variant-glass"]));
  });

  it("shows a placeholder when the category has no items", () => {
    useStore.setState({ activeCategory: "FOOD", items: [merchItem] });
    render(<TableItemList />);
    expect(screen.getByText("Nothing in this category yet.")).toBeInTheDocument();
  });
});
