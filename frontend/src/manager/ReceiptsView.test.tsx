// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReceiptsView } from "./ReceiptsView";
import { api } from "../lib/api";

vi.mock("../lib/api", () => ({ api: { getVenueSettings: vi.fn(), updateVenueSettings: vi.fn() } }));

describe("ReceiptsView", () => {
  it("saves a new printer address with the owner's login", async () => {
    const current = { breweryName: "Lakeside Brewing", breweryAddress: "1 Shore Rd", printerIp: "192.168.1.51" };
    vi.mocked(api.getVenueSettings).mockResolvedValue(current);
    vi.mocked(api.updateVenueSettings).mockResolvedValue({ ...current, printerIp: "192.168.1.60" });
    const user = userEvent.setup();
    render(<ReceiptsView />);

    const printer = await screen.findByTestId("receipts-printerIp");
    expect(screen.getByTestId("receipts-save")).toBeDisabled();
    await user.clear(printer);
    await user.type(printer, "192.168.1.60");
    await user.click(screen.getByTestId("receipts-save"));
    await user.type(screen.getByLabelText("Username"), "owner");
    await user.type(screen.getByLabelText("Password"), "pw");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateVenueSettings).toHaveBeenCalledWith(
        { ...current, printerIp: "192.168.1.60" },
        { staffUsername: "owner", staffPassword: "pw" }
      )
    );
  });
});
