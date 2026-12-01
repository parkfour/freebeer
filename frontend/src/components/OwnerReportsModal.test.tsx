// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OwnerReportsModal } from "./OwnerReportsModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";

vi.mock("../lib/api", () => ({
  api: { getSalesReport: vi.fn(), getItemSalesReport: vi.fn(), getCashReconciliationReport: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ ownerReportsOpen: true });
});

describe("OwnerReportsModal", () => {
  it("does not render when closed", () => {
    useStore.setState({ ownerReportsOpen: false });
    render(<OwnerReportsModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("requires a manager login before running the report, then fetches all three reports for the chosen range", async () => {
    vi.mocked(api.getSalesReport).mockResolvedValue([
      { date: "2026-09-01", tender: "CASH", grossSales: 7.56, tax: 0.56, tips: 1, refunds: 0, net: 8.56, taxes: [{ name: "State", amount: 0.56 }] },
      {
        date: "2026-09-01",
        tender: "CARD",
        grossSales: 10.75,
        tax: 0.75,
        tips: 0,
        refunds: 0,
        net: 10.75,
        taxes: [{ name: "City", amount: 0.1 }, { name: "State", amount: 0.65 }],
      },
    ]);
    vi.mocked(api.getItemSalesReport).mockResolvedValue([{ itemName: "Test Beer", variantName: "16oz Pint", quantity: 1, revenue: 7 }]);
    vi.mocked(api.getCashReconciliationReport).mockResolvedValue([]);

    const user = userEvent.setup();
    render(<OwnerReportsModal />);

    await user.click(screen.getByTestId("report-run"));
    expect(api.getSalesReport).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "owner1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(api.getSalesReport).toHaveBeenCalled());
    expect(api.getItemSalesReport).toHaveBeenCalled();
    expect(api.getCashReconciliationReport).toHaveBeenCalled();

    const [, , creds] = vi.mocked(api.getSalesReport).mock.calls[0];
    expect(creds).toEqual({ staffUsername: "owner1", staffPassword: "hunter2" });

    await waitFor(() => expect(screen.getByTestId("report-sales-table")).toHaveTextContent("$8.56"));
    // Each tax totalled across the range, to remit separately.
    const breakdown = screen.getByTestId("report-tax-breakdown");
    expect(breakdown).toHaveTextContent("State$1.21");
    expect(breakdown).toHaveTextContent("City$0.10");
  });

  it("switches between sales/items/cash tabs after loading", async () => {
    vi.mocked(api.getSalesReport).mockResolvedValue([]);
    vi.mocked(api.getItemSalesReport).mockResolvedValue([{ itemName: "Test Beer", variantName: "16oz Pint", quantity: 3, revenue: 21 }]);
    vi.mocked(api.getCashReconciliationReport).mockResolvedValue([]);

    const user = userEvent.setup();
    render(<OwnerReportsModal />);
    await user.click(screen.getByTestId("report-run"));
    await user.type(screen.getByLabelText("Username"), "owner1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await screen.findByTestId("report-sales-table");
    await user.click(screen.getByTestId("report-tab-items"));
    expect(screen.getByTestId("report-items-table")).toHaveTextContent("21.00");
  });

  it("shows an error inline and stays open if the report call fails", async () => {
    vi.mocked(api.getSalesReport).mockRejectedValue(new Error("Invalid username or password."));
    const user = userEvent.setup();
    render(<OwnerReportsModal />);

    await user.click(screen.getByTestId("report-run"));
    await user.type(screen.getByLabelText("Username"), "owner1");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Invalid username or password.")).toBeInTheDocument());
  });
});
