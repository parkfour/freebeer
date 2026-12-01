// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestItemCard } from "./GuestItemCard";
import { useGuestStore } from "../store/useGuestStore";
import { getOfflineQueueService } from "./offlineQueue";
import type { Item } from "../types";

vi.mock("./offlineQueue", () => ({
  getOfflineQueueService: vi.fn(),
}));

const item: Item = {
  id: "item-1",
  name: "Taproom Sticker",
  category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001",
  active: true,
  description: "A holographic sticker of our logo.",
  internalNotes: "Staff-only note that should never render here.",
  variants: [{ id: "variant-1", itemId: "item-1", name: "Sticker", price: "3.00", volumeOz: null, associatedTapId: null }],
};

const submitOrEnqueue = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  useGuestStore.setState({
    tab: { id: "tab-1", tabName: "Guest", status: "OPEN", openedAt: "", closedAt: null, orderItems: [], guestOrderRequests: [] },
  });
  vi.mocked(getOfflineQueueService).mockReturnValue({ submitOrEnqueue } as any);
  submitOrEnqueue.mockResolvedValue([{ id: "req-1", tabId: "tab-1", variantId: "variant-1", status: "PENDING" }]);
});

describe("GuestItemCard", () => {
  it("shows the item's description and never its internalNotes", () => {
    render(<GuestItemCard item={item} />);
    expect(screen.getByTestId("guest-item-item-1-description")).toHaveTextContent("A holographic sticker of our logo.");
    expect(screen.queryByText("Staff-only note that should never render here.")).not.toBeInTheDocument();
  });

  it("submits a variant through the offline-queue-aware path when tapped", async () => {
    const user = userEvent.setup();
    render(<GuestItemCard item={item} />);

    await user.click(screen.getByTestId("guest-item-variant-variant-1"));

    expect(submitOrEnqueue).toHaveBeenCalledWith("tab-1", ["variant-1"]);
  });

  it("disables variant buttons when there's no open tab", () => {
    useGuestStore.setState({ tab: null });
    render(<GuestItemCard item={item} />);
    expect(screen.getByTestId("guest-item-variant-variant-1")).toBeDisabled();
  });
});
