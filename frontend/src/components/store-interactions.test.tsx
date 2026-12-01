// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LeftNav } from "./LeftNav";
import { TapButton } from "./TapButton";
import { useStore } from "../store/useStore";
import type { Tap } from "../types";

const tap: Tap = {
  id: "tap-1",
  tapNumber: 1,
  beerName: "Foggy Ridge Haze",
  style: "New England IPA",
  abv: 6.8,
  kegCapacityOz: 1984,
  remainingOz: 1500,
  active: true,
};

beforeEach(() => {
  useStore.setState({
    activeCategory: "DRAFT",
    pourSizeTapId: null,
    editTapId: null,
    flightBuilderOpen: false,
    flightSelectedTapIds: [],
    taps: [tap],
  });
});

describe("button presses update Zustand store state", () => {
  it("pressing a left-nav category button updates activeCategory in the store", async () => {
    const user = userEvent.setup();
    render(<LeftNav />);

    expect(useStore.getState().activeCategory).toBe("DRAFT");

    await user.click(screen.getByTestId("nav-category-MERCH"));

    expect(useStore.getState().activeCategory).toBe("MERCH");
    expect(screen.getByTestId("nav-category-MERCH")).toHaveClass("bg-[var(--pos-accent)]");
    expect(screen.getByTestId("nav-category-DRAFT")).not.toHaveClass("bg-[var(--pos-accent)]");
  });

  it("pressing a tap button opens the pour size modal by setting pourSizeTapId", async () => {
    const user = userEvent.setup();
    render(<TapButton tap={tap} />);

    expect(useStore.getState().pourSizeTapId).toBeNull();

    await user.click(screen.getByTestId("tap-button-1"));

    expect(useStore.getState().pourSizeTapId).toBe("tap-1");
  });

  it("does not open the pour size modal for an empty keg", async () => {
    const emptyTap = { ...tap, remainingOz: 0 };
    const user = userEvent.setup();
    render(<TapButton tap={emptyTap} />);

    expect(screen.getByTestId("tap-button-1")).toBeDisabled();
    await user.click(screen.getByTestId("tap-button-1"));

    expect(useStore.getState().pourSizeTapId).toBeNull();
  });

  it("pressing the edit-pencil icon opens the tap edit modal instead of the pour size modal", async () => {
    const user = userEvent.setup();
    render(<TapButton tap={tap} />);

    await user.click(screen.getByTestId("tap-button-1-edit"));

    expect(useStore.getState().editTapId).toBe("tap-1");
    expect(useStore.getState().pourSizeTapId).toBeNull();
  });
});
