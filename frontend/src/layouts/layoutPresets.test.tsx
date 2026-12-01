// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { PresetToast } from "./PresetToast";
import { PresetSquare } from "./PresetSquare";
import { useStore } from "../store/useStore";
import type { Item, Tab } from "../types";

function makeTab(): Tab {
  return {
    id: "tab-1",
    tabName: "Table 4",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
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
            taxCategoryId: "00000000-0000-0000-0000-000000000001",
            taxCategory: { id: "00000000-0000-0000-0000-000000000001", name: "Standard", taxes: [{ id: "tax-8", name: "Sales tax", kind: "PERCENT" as const, amount: "8", compound: false, sortOrder: 0, active: true }], isDefault: true },
            active: true,
            variants: [],
          },
        },
      },
    ],
  };
}

function makeItems(): Item[] {
  return [
    {
      id: "item-1",
      name: "House IPA",
      category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001",
      active: true,
      variants: [{ id: "v-1", itemId: "item-1", name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: null }],
    },
  ];
}

beforeEach(() => {
  useStore.setState({
    activeCategory: "DRAFT",
    taps: [],
    items: makeItems(),
    tabs: [makeTab()],
    selectedTabId: "tab-1",
  });
});

describe("Layout presets render identical business data (Phase 3.7 rule: no duplicated logic across layouts)", () => {
  it.each([
    ["PresetToast", PresetToast],
    ["PresetSquare", PresetSquare],
  ])("%s renders the same bill line items as the shared ActiveBillSidebar", (_name, Preset) => {
    render(<Preset />);
    const lineItems = screen.getByTestId("bill-line-items");
    expect(lineItems).toHaveTextContent("House IPA — 16oz Pint");
    expect(lineItems).toHaveTextContent("$7.00");
    expect(screen.getByTestId("bill-total")).toHaveTextContent("$7.56"); // 7.00 + 8% tax, same billing.ts for both
  });

  it.each([
    ["PresetToast", PresetToast],
    ["PresetSquare", PresetSquare],
  ])("%s renders the same active-category controls, driven by the same store", (_name, Preset) => {
    render(<Preset />);
    expect(screen.getByTestId("nav-category-DRAFT")).toHaveClass("bg-[var(--pos-accent)]");
    expect(screen.getByTestId("nav-category-MERCH")).not.toHaveClass("bg-[var(--pos-accent)]");
    expect(screen.getByTestId("nav-category-CAN_BOTTLE")).toBeInTheDocument();
    expect(screen.getByTestId("nav-category-FOOD")).toBeInTheDocument();
  });

  it("both presets share the exact same category-switching logic (clicking MERCH updates the one shared store)", async () => {
    const { unmount } = render(<PresetToast />);
    screen.getByTestId("nav-category-MERCH").click();
    expect(useStore.getState().activeCategory).toBe("MERCH");
    unmount();

    useStore.setState({ activeCategory: "DRAFT" });
    render(<PresetSquare />);
    screen.getByTestId("nav-category-MERCH").click();
    expect(useStore.getState().activeCategory).toBe("MERCH");
  });
});
