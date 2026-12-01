// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FloorMap } from "./FloorMap";
import { useStore } from "../store/useStore";
import type { Tab } from "../types";

vi.mock("../lib/api", () => ({
  api: { createTab: vi.fn(), preauthTab: vi.fn(), getTab: vi.fn() },
}));

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    tableNumber: 5,
    seatNumber: null,
    orderItems: [],
    ...overrides,
  };
}

const tables = [
  { id: "table-a", tableNumber: 5, posRow: 0, posCol: 0 },
  { id: "table-b", tableNumber: 7, posRow: 0, posCol: 1 },
];
const seats = [{ id: "seat-a", seatNumber: 1, posRow: 1, posCol: 0 }];

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ tabs: [], featureFlags: null });
});

describe("FloorMap", () => {
  it("shows an empty-map message when nothing is placed", () => {
    render(<FloorMap tables={[]} seats={[]} onTabReady={vi.fn()} />);
    expect(screen.getByText("No floor map set up yet.")).toBeInTheDocument();
  });

  it("renders placed tables and seats as Open", () => {
    render(<FloorMap tables={tables} seats={seats} onTabReady={vi.fn()} />);
    expect(screen.getByTestId("map-table-5")).toHaveTextContent("Open");
    expect(screen.getByTestId("map-table-7")).toHaveTextContent("Open");
    expect(screen.getByTestId("map-seat-1")).toHaveTextContent("Open");
  });

  it("does not render an unplaced table", () => {
    render(<FloorMap tables={[{ id: "table-c", tableNumber: 9, posRow: null, posCol: null }]} seats={[]} onTabReady={vi.fn()} />);
    expect(screen.queryByTestId("map-table-9")).not.toBeInTheDocument();
  });

  it("tapping an occupied tile hands the existing tab back directly, without opening the Open Tab prompt", async () => {
    useStore.setState({ tabs: [makeTab()] });
    const onTabReady = vi.fn();
    const user = userEvent.setup();
    render(<FloorMap tables={tables} seats={seats} onTabReady={onTabReady} />);

    await user.click(screen.getByTestId("map-table-5"));
    expect(onTabReady).toHaveBeenCalledWith(expect.objectContaining({ id: "tab-1" }));
    expect(screen.queryByRole("dialog", { name: "Open Tab" })).not.toBeInTheDocument();
  });

  it("tapping an empty table tile opens the Open Tab prompt, pre-filled with the table's default name", async () => {
    const user = userEvent.setup();
    render(<FloorMap tables={tables} seats={seats} onTabReady={vi.fn()} />);

    await user.click(screen.getByTestId("map-table-7"));

    const dialog = screen.getByRole("dialog", { name: "Open Tab" });
    expect(dialog).toHaveTextContent("Open Table 7");
    expect(screen.getByTestId("open-tab-name-input")).toHaveValue("Table 7");
  });

  it("tapping an empty seat tile opens the Open Tab prompt, pre-filled with the seat's default name (the fix for the missing open-tab affordance)", async () => {
    const user = userEvent.setup();
    render(<FloorMap tables={tables} seats={seats} onTabReady={vi.fn()} />);

    await user.click(screen.getByTestId("map-seat-1"));

    const dialog = screen.getByRole("dialog", { name: "Open Tab" });
    expect(dialog).toHaveTextContent("Open Bar 1");
    expect(screen.getByTestId("open-tab-name-input")).toHaveValue("Bar 1");
  });

  it("cancelling the prompt closes it without resolving a tab", async () => {
    const onTabReady = vi.fn();
    const user = userEvent.setup();
    render(<FloorMap tables={tables} seats={seats} onTabReady={onTabReady} />);

    await user.click(screen.getByTestId("map-seat-1"));
    await user.click(screen.getByLabelText("Cancel"));

    expect(screen.queryByRole("dialog", { name: "Open Tab" })).not.toBeInTheDocument();
    expect(onTabReady).not.toHaveBeenCalled();
  });
});
