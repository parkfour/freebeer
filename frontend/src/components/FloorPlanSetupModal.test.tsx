// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FloorPlanSetupModal } from "./FloorPlanSetupModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";

vi.mock("../lib/api", () => ({
  api: {
    getTables: vi.fn(),
    getSeats: vi.fn(),
    createFloorPlanTable: vi.fn(),
    setTablePosition: vi.fn(),
    createSeat: vi.fn(),
    setSeatPosition: vi.fn(),
    deleteSeat: vi.fn(),
  },
}));

const creds = { staffUsername: "manager1", staffPassword: "hunter2" };

async function confirmStepUp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Username"), creds.staffUsername);
  await user.type(screen.getByLabelText("Password"), creds.staffPassword);
  await user.click(screen.getByRole("button", { name: "Confirm" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    floorPlanSetupOpen: true,
    tables: [{ id: "table-a", tableNumber: 5, posRow: 0, posCol: 0 }],
    seats: [{ id: "seat-a", seatNumber: 1, posRow: 1, posCol: 0 }],
  });
  vi.mocked(api.getTables).mockResolvedValue(useStore.getState().tables);
  vi.mocked(api.getSeats).mockResolvedValue(useStore.getState().seats);
});

describe("FloorPlanSetupModal", () => {
  it("renders placed tables and seats as grid tiles", () => {
    render(<FloorPlanSetupModal />);
    expect(screen.getByTestId("floor-plan-tile-table-5")).toBeInTheDocument();
    expect(screen.getByTestId("floor-plan-tile-seat-1")).toBeInTheDocument();
  });

  it("empty cells are inert until a Place mode is armed", async () => {
    const user = userEvent.setup();
    render(<FloorPlanSetupModal />);
    expect(screen.getByTestId("floor-plan-cell-0-1")).toBeDisabled();

    await user.click(screen.getByTestId("floor-plan-place-table"));
    expect(screen.getByTestId("floor-plan-cell-0-1")).toBeEnabled();
  });

  it("places a new table at the next auto-number through one step-up login", async () => {
    vi.mocked(api.createFloorPlanTable).mockResolvedValue({ id: "table-b", tableNumber: 6, qrToken: "x", posRow: 0, posCol: 1 });
    const user = userEvent.setup();
    render(<FloorPlanSetupModal />);

    await user.click(screen.getByTestId("floor-plan-place-table"));
    await user.click(screen.getByTestId("floor-plan-cell-0-1"));
    await confirmStepUp(user);

    await waitFor(() => expect(api.createFloorPlanTable).toHaveBeenCalledWith(6, { posRow: 0, posCol: 1 }, creds));
    await waitFor(() => expect(api.getTables).toHaveBeenCalled());
  });

  it("places a new seat at the next auto-number", async () => {
    vi.mocked(api.createSeat).mockResolvedValue({ id: "seat-b", seatNumber: 2, posRow: 1, posCol: 1 });
    const user = userEvent.setup();
    render(<FloorPlanSetupModal />);

    await user.click(screen.getByTestId("floor-plan-place-seat"));
    await user.click(screen.getByTestId("floor-plan-cell-1-1"));
    await confirmStepUp(user);

    await waitFor(() => expect(api.createSeat).toHaveBeenCalledWith(2, { posRow: 1, posCol: 1 }, creds));
  });

  it("selecting a placed table tile, then Move, relocates it on the next empty-cell tap", async () => {
    vi.mocked(api.setTablePosition).mockResolvedValue({ id: "table-a", tableNumber: 5, posRow: 2, posCol: 3 });
    const user = userEvent.setup();
    render(<FloorPlanSetupModal />);

    await user.click(screen.getByTestId("floor-plan-tile-table-5"));
    await user.click(screen.getByTestId("floor-plan-move"));
    await user.click(screen.getByTestId("floor-plan-cell-2-3"));
    await confirmStepUp(user);

    await waitFor(() => expect(api.setTablePosition).toHaveBeenCalledWith("table-a", { posRow: 2, posCol: 3 }, creds));
  });

  it("selecting a placed table tile, then Remove, unplaces it (doesn't delete it)", async () => {
    vi.mocked(api.setTablePosition).mockResolvedValue({ id: "table-a", tableNumber: 5, posRow: null, posCol: null });
    const user = userEvent.setup();
    render(<FloorPlanSetupModal />);

    await user.click(screen.getByTestId("floor-plan-tile-table-5"));
    await user.click(screen.getByTestId("floor-plan-remove"));
    await confirmStepUp(user);

    await waitFor(() => expect(api.setTablePosition).toHaveBeenCalledWith("table-a", { posRow: null, posCol: null }, creds));
    expect(api.deleteSeat).not.toHaveBeenCalled();
  });

  it("selecting a placed seat tile, then Remove, deletes it entirely", async () => {
    vi.mocked(api.deleteSeat).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<FloorPlanSetupModal />);

    await user.click(screen.getByTestId("floor-plan-tile-seat-1"));
    await user.click(screen.getByTestId("floor-plan-remove"));
    await confirmStepUp(user);

    await waitFor(() => expect(api.deleteSeat).toHaveBeenCalledWith("seat-a", creds));
  });
});
