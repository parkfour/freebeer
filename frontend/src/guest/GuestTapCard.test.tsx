// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { GuestTapCard } from "./GuestTapCard";
import { useGuestStore } from "../store/useGuestStore";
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
  description: "Bright and citrusy, brewed with Citra hops.",
  internalNotes: "Staff-only note that should never render here.",
};

beforeEach(() => {
  useGuestStore.setState({ tab: { id: "tab-1", tabName: "Guest", status: "OPEN", openedAt: "", closedAt: null, orderItems: [], guestOrderRequests: [] } });
});

describe("GuestTapCard", () => {
  it("shows the tap's description when present", () => {
    render(<GuestTapCard tap={tap} />);
    expect(screen.getByTestId("guest-tap-1-description")).toHaveTextContent("Bright and citrusy, brewed with Citra hops.");
  });

  it("never renders internalNotes to a guest", () => {
    render(<GuestTapCard tap={tap} />);
    expect(screen.queryByText("Staff-only note that should never render here.")).not.toBeInTheDocument();
  });

  it("renders nothing extra when there's no description", () => {
    render(<GuestTapCard tap={{ ...tap, description: null }} />);
    expect(screen.queryByTestId("guest-tap-1-description")).not.toBeInTheDocument();
  });
});
