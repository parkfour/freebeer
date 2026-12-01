// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TapSetupModal } from "./TapSetupModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Tap, Item, VenueFeatureFlags } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    createTap: vi.fn(),
    updateTap: vi.fn(),
    setTapPourSizes: vi.fn(),
    getTaps: vi.fn(),
    getItems: vi.fn(),
  },
}));

const tap1: Tap = {
  id: "tap-1",
  tapNumber: 1,
  beerName: "Foggy Ridge Haze",
  style: "New England IPA",
  abv: 6.8,
  kegCapacityOz: 1984,
  remainingOz: 1984,
  active: true,
};

const foggyItem: Item = {
  id: "item-1",
  name: "Foggy Ridge Haze",
  category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001",
  active: true,
  variants: [
    { id: "v-full", itemId: "item-1", name: "16oz Pour", price: "7.00", volumeOz: 16, associatedTapId: "tap-1", pourSizeType: "FULL_POUR" },
    { id: "v-half", itemId: "item-1", name: "8oz Half Pour", price: "3.50", volumeOz: 8, associatedTapId: "tap-1", pourSizeType: "HALF_POUR" },
  ],
};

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
  useStore.setState({
    tapSetupOpen: true,
    taps: [tap1],
    items: [foggyItem],
    featureFlags: makeFlags(),
  });
  vi.mocked(api.getTaps).mockResolvedValue([tap1]);
  vi.mocked(api.getItems).mockResolvedValue([foggyItem]);
});

describe("TapSetupModal", () => {
  it("does not render when closed", () => {
    useStore.setState({ tapSetupOpen: false });
    render(<TapSetupModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lists existing taps", () => {
    render(<TapSetupModal />);
    const row = screen.getByTestId("tap-setup-tap-1");
    expect(row).toHaveTextContent("Tap 1");
    expect(row).toHaveTextContent("Foggy Ridge Haze");
  });

  it("New Tap opens a blank form with the next tap number pre-filled", async () => {
    const user = userEvent.setup();
    render(<TapSetupModal />);
    await user.click(screen.getByTestId("tap-setup-new"));

    expect(screen.getByTestId("tap-setup-tap-number")).toHaveValue(2);
    expect(screen.getByTestId("tap-setup-beer-name")).toHaveValue("");
    // No optional sizes offered by default on a brand-new tap.
    expect(screen.getByTestId("tap-setup-offer-halfPourPrice")).toHaveTextContent("Not offered");
  });

  it("editing an existing tap pre-fills beer info, full pour, and any configured optional sizes", async () => {
    const user = userEvent.setup();
    render(<TapSetupModal />);
    await user.click(screen.getByTestId("tap-setup-tap-1-edit"));

    expect(screen.getByTestId("tap-setup-beer-name")).toHaveValue("Foggy Ridge Haze");
    expect(screen.getByTestId("tap-setup-full-pour-volume")).toHaveValue(16);
    expect(screen.getByTestId("tap-setup-full-pour-price")).toHaveValue(7);
    expect(screen.getByTestId("tap-setup-offer-halfPourPrice")).toHaveTextContent("Offering");
    expect(screen.getByTestId("tap-setup-halfPourPrice")).toHaveValue(3.5);
    // Not configured on this tap — stays "Not offered" even though half
    // pours ARE enabled venue-wide (offered/not is per-tap, not per-flag).
    expect(screen.getByTestId("tap-setup-offer-crowlerPrice")).toHaveTextContent("Not offered");
  });

  it("shows a venue-wide-disabled hint on an optional size without hiding its field", async () => {
    useStore.setState({ featureFlags: makeFlags({ crowlersEnabled: false }) });
    const user = userEvent.setup();
    render(<TapSetupModal />);
    await user.click(screen.getByTestId("tap-setup-new"));

    expect(screen.getByTestId("tap-setup-offer-crowlerPrice")).toBeInTheDocument();
    expect(screen.getByText(/Crowler/)).toBeInTheDocument();
    expect(screen.getByText(/disabled venue-wide/)).toBeInTheDocument();
  });

  it("toggling an optional size on reveals its price input; toggling off hides it", async () => {
    const user = userEvent.setup();
    render(<TapSetupModal />);
    await user.click(screen.getByTestId("tap-setup-new"));

    expect(screen.queryByTestId("tap-setup-flightPrice")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("tap-setup-offer-flightPrice"));
    expect(screen.getByTestId("tap-setup-flightPrice")).toBeInTheDocument();
    await user.click(screen.getByTestId("tap-setup-offer-flightPrice"));
    expect(screen.queryByTestId("tap-setup-flightPrice")).not.toBeInTheDocument();
  });

  it("creates a new tap and its pour sizes through one step-up login", async () => {
    vi.mocked(api.createTap).mockResolvedValue({ ...tap1, id: "tap-2", tapNumber: 2, beerName: "New Beer" });
    vi.mocked(api.setTapPourSizes).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<TapSetupModal />);
    await user.click(screen.getByTestId("tap-setup-new"));

    await user.type(screen.getByTestId("tap-setup-beer-name"), "New Beer");
    await user.type(screen.getByTestId("tap-setup-style"), "Lager");
    await user.click(screen.getByTestId("tap-setup-offer-growlerPrice"));
    await user.clear(screen.getByTestId("tap-setup-growlerPrice"));
    await user.type(screen.getByTestId("tap-setup-growlerPrice"), "22");
    await user.click(screen.getByTestId("tap-setup-save"));

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    const creds = { staffUsername: "manager1", staffPassword: "hunter2" };
    await waitFor(() =>
      expect(api.createTap).toHaveBeenCalledWith(
        expect.objectContaining({ tapNumber: 2, beerName: "New Beer", style: "Lager" }),
        creds
      )
    );
    expect(api.setTapPourSizes).toHaveBeenCalledWith(
      "tap-2",
      expect.objectContaining({
        beerName: "New Beer",
        fullPour: { volumeOz: 16, price: 7 },
        growlerPrice: 22,
      }),
      creds
    );
    await waitFor(() => expect(api.getTaps).toHaveBeenCalled());
  });

  it("editing saves through updateTap rather than createTap", async () => {
    vi.mocked(api.updateTap).mockResolvedValue(tap1);
    vi.mocked(api.setTapPourSizes).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<TapSetupModal />);
    await user.click(screen.getByTestId("tap-setup-tap-1-edit"));
    await user.click(screen.getByTestId("tap-setup-save"));

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateTap).toHaveBeenCalledWith(
        "tap-1",
        expect.objectContaining({ beerName: "Foggy Ridge Haze" }),
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
    expect(api.createTap).not.toHaveBeenCalled();
  });
});
