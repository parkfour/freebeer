// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import GuestMenuPage from "./GuestMenuPage";
import { guestApi } from "../lib/guestApi";
import type { Item, Tap } from "../types";

vi.mock("../lib/guestApi", () => ({
  guestApi: { getMenu: vi.fn() },
}));

function makeTap(overrides: Partial<Tap> = {}): Tap {
  return {
    id: "tap-1",
    tapNumber: 1,
    beerName: "Foggy Ridge Haze",
    style: "New England IPA",
    abv: 6.8,
    kegCapacityOz: 1984,
    remainingOz: 1984,
    active: true,
    ...overrides,
  };
}

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "item-1",
    name: "Taproom Sticker",
    category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001",
    active: true,
    variants: [{ id: "variant-1", itemId: "item-1", name: "Sticker", price: "3.00", volumeOz: null, associatedTapId: null }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GuestMenuPage", () => {
  it("shows the tap list once the menu loads", async () => {
    vi.mocked(guestApi.getMenu).mockResolvedValue({ taps: [makeTap()], items: [] });

    render(<GuestMenuPage />);

    expect(screen.getByText(/Loading menu/i)).toBeInTheDocument();
    expect(await screen.findByText("Foggy Ridge Haze")).toBeInTheDocument();
    expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument();
  });

  // The bug this guards against: GuestMenuPage's fetch used to have no
  // .catch() at all, so a failed request (a wrong nginx proxy path, a
  // network error, anything) left the page stuck on "Loading menu..."
  // forever instead of showing anything — exactly what happened the
  // first time this route was proxied through the public tunnel with a
  // path mismatch.
  it("shows an error instead of loading forever when the menu fails to load", async () => {
    vi.mocked(guestApi.getMenu).mockRejectedValue(new Error("Could not load the menu."));

    render(<GuestMenuPage />);

    expect(await screen.findByText("Could not load the menu.")).toBeInTheDocument();
    expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument();
  });

  it("shows a tap's description when present", async () => {
    vi.mocked(guestApi.getMenu).mockResolvedValue({
      taps: [makeTap({ description: "Bright and citrusy, brewed with Citra hops." })],
      items: [],
    });

    render(<GuestMenuPage />);

    expect(await screen.findByTestId("menu-tap-1-description")).toHaveTextContent(
      "Bright and citrusy, brewed with Citra hops."
    );
  });

  it("shows non-draft items (merch/food) with their description and variant prices", async () => {
    vi.mocked(guestApi.getMenu).mockResolvedValue({
      taps: [],
      items: [makeItem({ description: "A holographic sticker of our logo." })],
    });

    render(<GuestMenuPage />);

    expect(await screen.findByTestId("menu-item-item-1")).toBeInTheDocument();
    expect(screen.getByText("Taproom Sticker")).toBeInTheDocument();
    expect(screen.getByTestId("menu-item-item-1-description")).toHaveTextContent("A holographic sticker of our logo.");
    expect(screen.getByText("$3.00")).toBeInTheDocument();
  });

  it("never shows a draft-category item's own card — draft beer is only shown via its tap", async () => {
    vi.mocked(guestApi.getMenu).mockResolvedValue({
      taps: [makeTap()],
      items: [makeItem({ id: "item-draft", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", name: "Foggy Ridge Haze (menu item)" })],
    });

    render(<GuestMenuPage />);

    await screen.findByText("Foggy Ridge Haze");
    expect(screen.queryByTestId("menu-item-item-draft")).not.toBeInTheDocument();
  });
});
