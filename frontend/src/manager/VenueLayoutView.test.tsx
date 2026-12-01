// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VenueLayoutView } from "./VenueLayoutView";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";

vi.mock("../lib/api", () => ({ api: { getVenueSettings: vi.fn(), getTableQrCodes: vi.fn() } }));

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ floorPlanSetupOpen: false, tables: [] });
  vi.mocked(api.getVenueSettings).mockResolvedValue({ breweryName: "Lakeside Brewing", breweryAddress: "", printerIp: "192.168.1.51" });
});

describe("VenueLayoutView", () => {
  it("opens the Floor Plan Setup modal", async () => {
    const user = userEvent.setup();
    render(<VenueLayoutView />);

    await user.click(screen.getByTestId("open-floor-plan-setup"));

    expect(useStore.getState().floorPlanSetupOpen).toBe(true);
  });

  it("makes a printable sheet with one QR code per table, after the owner's login", async () => {
    vi.mocked(api.getTableQrCodes).mockResolvedValue([
      { id: "t1", tableNumber: 1, qrToken: "tok-one" },
      { id: "t2", tableNumber: 2, qrToken: "tok-two" },
    ]);
    const user = userEvent.setup();
    render(<VenueLayoutView />);

    const count = screen.getByTestId("qr-table-count");
    await user.clear(count);
    await user.type(count, "2");
    await user.click(screen.getByTestId("qr-make-codes"));
    await user.type(screen.getByLabelText("Username"), "owner");
    await user.type(screen.getByLabelText("Password"), "pw");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    expect(api.getTableQrCodes).toHaveBeenCalledWith(2, { staffUsername: "owner", staffPassword: "pw" });
    const card = await screen.findByTestId("qr-card-2");
    expect(card).toHaveTextContent("Lakeside Brewing");
    expect(card).toHaveTextContent("Table 2");
    await waitFor(() => expect(screen.getByAltText("QR code for table 2")).toHaveAttribute("src", expect.stringMatching(/^data:image\/png/)));
  });
});
