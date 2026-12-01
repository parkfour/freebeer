// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestOrderRail } from "./GuestOrderRail";
import { api } from "../lib/api";
import { useStore } from "../store/useStore";
import type { GuestOrderRequest } from "../types";

// A socket that can actually fire events, so these tests exercise the
// live-update path (the one that broke twice) rather than only the fetch.
const fakeSocket = vi.hoisted(() => {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  return {
    on: (event: string, h: (payload: unknown) => void) => void (handlers.get(event) ?? handlers.set(event, new Set()).get(event)!).add(h),
    off: (event: string, h: (payload: unknown) => void) => void handlers.get(event)?.delete(h),
    fire: (event: string, payload: unknown) => handlers.get(event)?.forEach((h) => h(payload)),
    listenerCount: () => [...handlers.values()].reduce((n, s) => n + s.size, 0),
    reset: () => handlers.clear(),
  };
});

vi.mock("../lib/socket", async (importActual) => ({
  SOCKET_EVENTS: (await importActual<typeof import("../lib/socket")>()).SOCKET_EVENTS,
  getSocket: () => fakeSocket,
}));

vi.mock("../lib/api", () => ({
  api: { getPendingOrderRequests: vi.fn(), fulfillOrderRequest: vi.fn(), rejectOrderRequest: vi.fn() },
}));

function orderRequest(overrides: Partial<GuestOrderRequest> = {}): GuestOrderRequest {
  return {
    id: "req-1",
    tabId: "tab-1",
    variantId: "v-1",
    status: "PENDING",
    orderItemId: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    variant: { id: "v-1", itemId: "item-1", name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: null, item: { id: "item-1", name: "Hazy IPA", category: "BEER", taxCategoryId: "tc-1", active: true, variants: [] } },
    ...overrides,
  } as GuestOrderRequest;
}

beforeEach(() => {
  vi.clearAllMocks();
  fakeSocket.reset();
  useStore.setState({ tabs: [{ id: "tab-1", tabName: "Table 5", status: "OPEN", openedAt: "", closedAt: null, orderItems: [] }] });
});

describe("GuestOrderRail", () => {
  it("renders nothing while there are no pending guest orders", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([]);
    const { container } = render(<GuestOrderRail />);
    await waitFor(() => expect(api.getPendingOrderRequests).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows pending orders from the initial fetch, labelled with the tab's name", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([orderRequest()]);
    render(<GuestOrderRail />);
    expect(await screen.findByRole("button", { name: "Fulfill Hazy IPA — 16oz Pint" })).toBeInTheDocument();
    expect(screen.getByText("Table 5")).toBeInTheDocument();
  });

  it("adds a guest order live, without a refresh, when the socket announces it", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([]);
    render(<GuestOrderRail />);
    await waitFor(() => expect(api.getPendingOrderRequests).toHaveBeenCalled());

    act(() => fakeSocket.fire("guest_order_received", { tabId: "tab-1", request: orderRequest({ id: "req-live" }) }));

    expect(screen.getByTestId("guest-order-request-req-live")).toBeInTheDocument();
  });

  it("drops an order when another terminal resolves it, but not on a PENDING status echo", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([orderRequest()]);
    render(<GuestOrderRail />);
    await screen.findByTestId("guest-order-request-req-1");

    act(() => fakeSocket.fire("guest_order_status_changed", { requestId: "req-1", status: "PENDING" }));
    expect(screen.getByTestId("guest-order-request-req-1")).toBeInTheDocument();

    act(() => fakeSocket.fire("guest_order_status_changed", { requestId: "req-1", status: "FULFILLED" }));
    expect(screen.queryByTestId("guest-order-request-req-1")).not.toBeInTheDocument();
  });

  it("fulfills an order when the card is tapped and removes it", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([orderRequest()]);
    vi.mocked(api.fulfillOrderRequest).mockResolvedValue(undefined as never);
    render(<GuestOrderRail />);

    await userEvent.click(await screen.findByRole("button", { name: /^Fulfill/ }));

    expect(api.fulfillOrderRequest).toHaveBeenCalledWith("req-1");
    await waitFor(() => expect(screen.queryByTestId("guest-order-request-req-1")).not.toBeInTheDocument());
  });

  it("keeps the order on the rail for a retry when fulfilling fails (e.g. keg ran dry)", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([orderRequest()]);
    vi.mocked(api.fulfillOrderRequest).mockRejectedValue(new Error("Tap is empty"));
    render(<GuestOrderRail />);

    const fulfill = await screen.findByRole("button", { name: /^Fulfill/ });
    await userEvent.click(fulfill);

    await waitFor(() => expect(fulfill).toBeEnabled());
    expect(screen.getByTestId("guest-order-request-req-1")).toBeInTheDocument();
  });

  it("rejects an order via its separate reject button", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([orderRequest()]);
    vi.mocked(api.rejectOrderRequest).mockResolvedValue(undefined as never);
    render(<GuestOrderRail />);

    await userEvent.click(await screen.findByRole("button", { name: /^Reject/ }));

    expect(api.rejectOrderRequest).toHaveBeenCalledWith("req-1");
    expect(api.fulfillOrderRequest).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId("guest-order-request-req-1")).not.toBeInTheDocument());
  });

  it("stops listening to the socket when unmounted", async () => {
    vi.mocked(api.getPendingOrderRequests).mockResolvedValue([]);
    const { unmount } = render(<GuestOrderRail />);
    expect(fakeSocket.listenerCount()).toBe(2);
    unmount();
    expect(fakeSocket.listenerCount()).toBe(0);
  });
});
