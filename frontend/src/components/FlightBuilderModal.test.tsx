// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FlightBuilderModal } from "./FlightBuilderModal";
import { useStore, MAX_FLIGHT_SELECTIONS } from "../store/useStore";
import type { Item, Tap } from "../types";
import { api } from "../lib/api";

vi.mock("../lib/api", () => ({
  api: { addOrderItems: vi.fn().mockResolvedValue(undefined) },
}));

function makeTaps(count: number): Tap[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `tap-${i + 1}`,
    tapNumber: i + 1,
    beerName: `Beer ${i + 1}`,
    style: "Test Style",
    abv: 5,
    kegCapacityOz: 100,
    remainingOz: 100,
    active: true,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    flightBuilderOpen: true,
    flightSelectedTapIds: [],
    taps: makeTaps(6),
    items: [],
    selectedTabId: "tab-1",
  });
});

describe("FlightBuilderModal selection limit", () => {
  it("does not render when the modal is closed", () => {
    useStore.setState({ flightBuilderOpen: false });
    render(<FlightBuilderModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the running selection count out of the required 4", async () => {
    const user = userEvent.setup();
    render(<FlightBuilderModal />);

    expect(screen.getByTestId("flight-selection-count")).toHaveTextContent("0 / 4 selected");

    await user.click(screen.getByTestId("flight-beer-1"));
    expect(screen.getByTestId("flight-selection-count")).toHaveTextContent("1 / 4 selected");
  });

  it("keeps the Add Flight button disabled until exactly 4 beers are selected", async () => {
    const user = userEvent.setup();
    render(<FlightBuilderModal />);

    const addButton = screen.getByTestId("add-flight-button");
    expect(addButton).toBeDisabled();

    for (let i = 1; i <= 3; i++) {
      await user.click(screen.getByTestId(`flight-beer-${i}`));
    }
    expect(addButton).toBeDisabled();

    await user.click(screen.getByTestId("flight-beer-4"));
    expect(addButton).toBeEnabled();
  });

  it("refuses a 5th selection once 4 beers are already selected", async () => {
    const user = userEvent.setup();
    render(<FlightBuilderModal />);

    for (let i = 1; i <= MAX_FLIGHT_SELECTIONS; i++) {
      await user.click(screen.getByTestId(`flight-beer-${i}`));
    }
    expect(useStore.getState().flightSelectedTapIds).toHaveLength(4);

    // A 5th, unselected beer button should be disabled and not add to the selection.
    const fifthButton = screen.getByTestId("flight-beer-5");
    expect(fifthButton).toBeDisabled();
    await user.click(fifthButton);
    expect(useStore.getState().flightSelectedTapIds).toHaveLength(4);
  });

  it("allows deselecting a chosen beer even while at the 4-selection cap", async () => {
    const user = userEvent.setup();
    render(<FlightBuilderModal />);

    for (let i = 1; i <= MAX_FLIGHT_SELECTIONS; i++) {
      await user.click(screen.getByTestId(`flight-beer-${i}`));
    }
    await user.click(screen.getByTestId("flight-beer-1"));

    expect(useStore.getState().flightSelectedTapIds).toHaveLength(3);
    expect(screen.getByTestId("flight-beer-5")).toBeEnabled();
  });

  it("does not submit when fewer than 4 beers are selected, even if clicked", async () => {
    const user = userEvent.setup();
    render(<FlightBuilderModal />);

    await user.click(screen.getByTestId("flight-beer-1"));
    await user.click(screen.getByTestId("add-flight-button"));

    expect(api.addOrderItems).not.toHaveBeenCalled();
  });

  it("finds each selected beer's flight variant by pourSizeType, not by its display name", async () => {
    // Deliberately named nothing like "4oz Flight" — the lookup must go
    // by pourSizeType, matching a venue free to name its own variants.
    const items: Item[] = Array.from({ length: MAX_FLIGHT_SELECTIONS }, (_, i) => ({
      id: `item-${i + 1}`,
      name: `Beer ${i + 1}`,
      category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001",
      active: true,
      variants: [
        { id: `full-${i + 1}`, itemId: `item-${i + 1}`, name: "Full Pour", price: "7.00", volumeOz: 16, associatedTapId: `tap-${i + 1}`, pourSizeType: "FULL_POUR" },
        { id: `taster-${i + 1}`, itemId: `item-${i + 1}`, name: "Taster", price: "2.50", volumeOz: 4, associatedTapId: `tap-${i + 1}`, pourSizeType: "FLIGHT" },
      ],
    }));
    useStore.setState({ items });
    const user = userEvent.setup();
    render(<FlightBuilderModal />);

    for (let i = 1; i <= MAX_FLIGHT_SELECTIONS; i++) {
      await user.click(screen.getByTestId(`flight-beer-${i}`));
    }
    await user.click(screen.getByTestId("add-flight-button"));

    expect(api.addOrderItems).toHaveBeenCalledWith("tab-1", ["taster-1", "taster-2", "taster-3", "taster-4"]);
  });
});
