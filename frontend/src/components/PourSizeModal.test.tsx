// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PourSizeModal } from "./PourSizeModal";
import { api } from "../lib/api";
import { useStore } from "../store/useStore";
import type { Item, Tap } from "../types";

vi.mock("../lib/api", () => ({ api: { addOrderItems: vi.fn() } }));

const tap = { id: "tap-1", tapNumber: 1, beerName: "Foggy Ridge Haze", remainingOz: 1000 } as Tap;

function variant(id: string, name: string, pourSizeType: string | null) {
  return { id, itemId: "item-1", name, price: "7.00", volumeOz: 16, associatedTapId: "tap-1", pourSizeType };
}

const item = {
  id: "item-1",
  name: "Foggy Ridge Haze",
  category: "DRAFT",
  active: true,
  taxCategoryId: "tax-1",
  variants: [
    variant("v-growler", "64oz Growler", "GROWLER"),
    variant("v-full", "16oz Pint", "FULL_POUR"),
    variant("v-other", "Taster", null),
    variant("v-half", "8oz Half", "HALF_POUR"),
  ],
} as unknown as Item;

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ pourSizeTapId: "tap-1", taps: [tap], items: [item], selectedTabId: "tab-1" });
});

describe("PourSizeModal", () => {
  it("lists the tap's pours smallest-first, with untyped pours last", () => {
    render(<PourSizeModal />);
    const names = screen.getAllByRole("button").map((b) => b.textContent ?? "").filter((t) => /oz|Taster/.test(t));
    expect(names.map((n) => n.replace(/\$.*/, ""))).toEqual(["8oz Half", "16oz Pint", "64oz Growler", "Taster"]);
  });

  it("adds the chosen pour to the selected tab and closes", async () => {
    vi.mocked(api.addOrderItems).mockResolvedValue(undefined as never);
    render(<PourSizeModal />);

    await userEvent.click(screen.getByRole("button", { name: /16oz Pint/ }));

    expect(api.addOrderItems).toHaveBeenCalledWith("tab-1", ["v-full"]);
    await waitFor(() => expect(useStore.getState().pourSizeTapId).toBeNull());
  });

  it("says why when the pour can't be added, and stays open for another choice", async () => {
    vi.mocked(api.addOrderItems).mockRejectedValue(new Error("Not enough beer left in tap 1."));
    render(<PourSizeModal />);

    await userEvent.click(screen.getByRole("button", { name: /64oz Growler/ }));

    expect(await screen.findByText("Not enough beer left in tap 1.")).toBeInTheDocument();
    expect(useStore.getState().pourSizeTapId).toBe("tap-1");
  });

  it("asks for a tab first and disables every pour when none is selected", () => {
    useStore.setState({ selectedTabId: null });
    render(<PourSizeModal />);

    expect(screen.getByText("Select or open a tab first.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /16oz Pint/ })).toBeDisabled();
  });

  it("renders nothing for a tap that no longer exists", () => {
    useStore.setState({ pourSizeTapId: "gone" });
    const { container } = render(<PourSizeModal />);
    expect(container).toBeEmptyDOMElement();
  });
});
