// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestPourModal } from "./GuestPourModal";
import { useGuestStore } from "../store/useGuestStore";
import { getOfflineQueueService } from "./offlineQueue";
import type { GuestOrderRequest, Tab, Tap } from "../types";

vi.mock("./offlineQueue", () => ({
  getOfflineQueueService: vi.fn(),
}));

const tap: Tap = {
  id: "tap-1",
  tapNumber: 1,
  beerName: "House IPA",
  style: "IPA",
  abv: 6.5,
  kegCapacityOz: 1984,
  remainingOz: 1000,
  active: true,
};

const variant = { id: "variant-1", itemId: "item-1", name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: "tap-1" };

const tab: Tab = {
  id: "tab-1",
  tabName: "Guest",
  status: "OPEN",
  openedAt: new Date().toISOString(),
  closedAt: null,
  orderItems: [],
  guestOrderRequests: [],
};

function fakeGuestOrderRequest(): GuestOrderRequest {
  return {
    id: "gor-1",
    tabId: "tab-1",
    variantId: "variant-1",
    status: "PENDING",
    orderItemId: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useGuestStore.setState({
    pourModalTapId: "tap-1",
    taps: [tap],
    items: [{ id: "item-1", name: "House IPA", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true, variants: [variant] }],
    tab,
  });
});

describe("GuestPourModal + offline queue", () => {
  it("appends the returned order request and closes when the submission succeeds live", async () => {
    const submitOrEnqueue = vi.fn().mockResolvedValue([fakeGuestOrderRequest()]);
    vi.mocked(getOfflineQueueService).mockReturnValue({ submitOrEnqueue } as any);

    const user = userEvent.setup();
    render(<GuestPourModal />);

    await user.click(screen.getByText("16oz Pint"));

    expect(submitOrEnqueue).toHaveBeenCalledWith("tab-1", ["variant-1"]);
    expect(useGuestStore.getState().tab?.guestOrderRequests).toHaveLength(1);
    expect(useGuestStore.getState().pourModalTapId).toBeNull(); // modal closed
  });

  it("closes the modal without appending anything when the order had to be queued (offline)", async () => {
    const submitOrEnqueue = vi.fn().mockResolvedValue(null); // queued, not submitted
    vi.mocked(getOfflineQueueService).mockReturnValue({ submitOrEnqueue } as any);

    const user = userEvent.setup();
    render(<GuestPourModal />);

    await user.click(screen.getByText("16oz Pint"));

    expect(useGuestStore.getState().tab?.guestOrderRequests).toHaveLength(0);
    expect(useGuestStore.getState().pourModalTapId).toBeNull(); // still closes — the banner elsewhere shows queued state
  });

  it("orders pour sizes by pourSizeType, not by a hardcoded name match", () => {
    useGuestStore.setState({
      items: [
        {
          id: "item-1",
          name: "House IPA",
          category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001",
          active: true,
          variants: [
            { id: "v-growler", itemId: "item-1", name: "Jug", price: "22.00", volumeOz: 64, associatedTapId: "tap-1", pourSizeType: "GROWLER" },
            { id: "v-full", itemId: "item-1", name: "Regular", price: "7.00", volumeOz: 16, associatedTapId: "tap-1", pourSizeType: "FULL_POUR" },
            { id: "v-taster", itemId: "item-1", name: "Taster", price: "2.50", volumeOz: 4, associatedTapId: "tap-1", pourSizeType: "FLIGHT" },
          ],
        },
      ],
    });
    vi.mocked(getOfflineQueueService).mockReturnValue({ submitOrEnqueue: vi.fn() } as any);
    render(<GuestPourModal />);

    const names = screen.getAllByRole("button").map((b) => b.textContent).filter((t): t is string => !!t && !t.includes("Close"));
    const order = ["Taster", "Regular", "Jug"];
    const positions = order.map((label) => names.findIndex((t) => t.includes(label)));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("shows an error and keeps the modal open when the order is genuinely rejected (not a connectivity issue)", async () => {
    const submitOrEnqueue = vi.fn().mockRejectedValue(new Error("Item variant is not found or inactive."));
    vi.mocked(getOfflineQueueService).mockReturnValue({ submitOrEnqueue } as any);

    const user = userEvent.setup();
    render(<GuestPourModal />);

    await user.click(screen.getByText("16oz Pint"));

    expect(await screen.findByText("Item variant is not found or inactive.")).toBeInTheDocument();
    expect(useGuestStore.getState().pourModalTapId).toBe("tap-1"); // stays open
  });
});
