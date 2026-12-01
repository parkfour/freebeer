// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import KitchenApp from "./KitchenApp";
import { api } from "../lib/api";
import type { KitchenTicket } from "../types";

vi.mock("../lib/api", () => ({
  api: { getKitchenTickets: vi.fn(), completeKitchenTicket: vi.fn() },
}));

vi.mock("../lib/socket", () => ({
  SOCKET_EVENTS: { KITCHEN_TICKET_RECEIVED: "kitchen_ticket_received", KITCHEN_TICKET_COMPLETED: "kitchen_ticket_completed" },
  getSocket: () => ({ on: vi.fn(), off: vi.fn() }),
  joinStaffRoom: vi.fn(),
}));

function ticket(overrides: Partial<KitchenTicket> = {}): KitchenTicket {
  return {
    id: "ticket-1",
    orderItemId: "oi-1",
    tabId: "tab-1",
    tableNumber: 5,
    status: "PENDING",
    createdAt: new Date().toISOString(),
    completedAt: null,
    orderItem: {
      id: "oi-1",
      tabId: "tab-1",
      variantId: "v-1",
      price: "9.00",
      volumeOzDeducted: 0,
      createdAt: new Date().toISOString(),
      variant: { id: "v-1", itemId: "item-1", name: "Regular", price: "9.00", volumeOz: null, associatedTapId: null, item: { id: "item-1", name: "Nachos", category: "FOOD", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true, variants: [] } },
    },
    tab: { id: "tab-1", tabName: "Table 5", status: "OPEN", openedAt: new Date().toISOString(), closedAt: null, orderItems: [] },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("KitchenApp", () => {
  it("lists pending tickets with item, variant, and table", async () => {
    vi.mocked(api.getKitchenTickets).mockResolvedValue([ticket()]);
    render(<KitchenApp />);

    const card = await screen.findByTestId("kitchen-ticket-ticket-1");
    expect(card).toHaveTextContent("Nachos");
    expect(card).toHaveTextContent("Regular");
    expect(card).toHaveTextContent("Table 5");
  });

  it("shows a placeholder when there are no pending tickets", async () => {
    vi.mocked(api.getKitchenTickets).mockResolvedValue([]);
    render(<KitchenApp />);
    expect(await screen.findByText("No pending tickets.")).toBeInTheDocument();
  });

  it("tapping a ticket marks it done and removes it from the list, no privilege required", async () => {
    vi.mocked(api.getKitchenTickets).mockResolvedValue([ticket()]);
    vi.mocked(api.completeKitchenTicket).mockResolvedValue(ticket({ status: "DONE" }));
    const user = userEvent.setup();
    render(<KitchenApp />);

    const card = await screen.findByTestId("kitchen-ticket-ticket-1");
    await user.click(card);

    await waitFor(() => expect(api.completeKitchenTicket).toHaveBeenCalledWith("ticket-1"));
    await waitFor(() => expect(screen.queryByTestId("kitchen-ticket-ticket-1")).not.toBeInTheDocument());
  });

  it("shows a disabled notice when kitchen routing is off", async () => {
    vi.mocked(api.getKitchenTickets).mockRejectedValue(new Error("Kitchen routing is currently disabled."));
    render(<KitchenApp />);
    expect(await screen.findByText("Kitchen routing is currently disabled.")).toBeInTheDocument();
  });

  it("shows an inline error if completing a ticket fails, without removing it", async () => {
    vi.mocked(api.getKitchenTickets).mockResolvedValue([ticket()]);
    vi.mocked(api.completeKitchenTicket).mockRejectedValue(new Error("Kitchen ticket ticket-1 is already DONE."));
    const user = userEvent.setup();
    render(<KitchenApp />);

    const card = await screen.findByTestId("kitchen-ticket-ticket-1");
    await user.click(card);

    await waitFor(() => expect(screen.getByText("Kitchen ticket ticket-1 is already DONE.")).toBeInTheDocument());
    expect(screen.getByTestId("kitchen-ticket-ticket-1")).toBeInTheDocument();
  });
});
