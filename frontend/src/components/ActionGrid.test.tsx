// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActionGrid } from "./ActionGrid";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Item } from "../types";

vi.mock("../lib/api", () => ({
  api: { addOrderItems: vi.fn(), updateTap: vi.fn(), updateItem: vi.fn() },
}));

const merchItem: Item = {
  id: "item-1",
  name: "Taproom Sticker",
  category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001",
  active: true,
  description: "A holographic sticker of our logo.",
  internalNotes: "Only 3 left in stock.",
  variants: [{ id: "variant-1", itemId: "item-1", name: "Sticker", price: "3.00", volumeOz: null, associatedTapId: null }],
};

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    activeCategory: "MERCH",
    taps: [],
    items: [merchItem],
    selectedTabId: "tab-1",
    editItemId: null,
  });
});

describe("ActionGrid non-draft categories", () => {
  it("groups variants under one card per item, showing the item's description", () => {
    render(<ActionGrid />);

    expect(screen.getByTestId(`item-card-${merchItem.id}`)).toBeInTheDocument();
    expect(screen.getByText("Taproom Sticker")).toBeInTheDocument();
    expect(screen.getByText("A holographic sticker of our logo.")).toBeInTheDocument();
    expect(screen.getByTestId(`item-card-${merchItem.id}-internal-notes`)).toHaveTextContent("Only 3 left in stock.");
  });

  it("adds the variant to the selected tab when a variant button is clicked", async () => {
    const user = userEvent.setup();
    render(<ActionGrid />);

    await user.click(screen.getByText("Sticker"));

    expect(api.addOrderItems).toHaveBeenCalledWith("tab-1", ["variant-1"]);
  });

  it("opens the item edit modal via the edit-pencil icon, without adding an order item", async () => {
    const user = userEvent.setup();
    render(<ActionGrid />);

    await user.click(screen.getByTestId(`item-card-${merchItem.id}-edit`));

    expect(useStore.getState().editItemId).toBe("item-1");
    expect(api.addOrderItems).not.toHaveBeenCalled();
  });
});
