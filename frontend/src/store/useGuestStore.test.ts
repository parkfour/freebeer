// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach } from "vitest";
import { useGuestStore } from "./useGuestStore";
import type { Tab, GuestOrderRequest, OrderItem } from "../types";

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Guest Tab",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    orderItems: [],
    guestOrderRequests: [],
    ...overrides,
  };
}

function makeRequest(overrides: Partial<GuestOrderRequest> = {}): GuestOrderRequest {
  return {
    id: "req-1",
    tabId: "tab-1",
    variantId: "variant-1",
    status: "PENDING",
    orderItemId: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  useGuestStore.setState({
    tab: null,
    taps: [],
    pourModalTapId: null,
    checkoutOpen: false,
    tipSelection: null,
  });
});

describe("useGuestStore", () => {
  it("appends newly submitted guest order requests to the current tab", () => {
    useGuestStore.setState({ tab: makeTab() });
    const requests = [makeRequest({ id: "req-1" }), makeRequest({ id: "req-2" })];

    useGuestStore.getState().appendGuestOrderRequests("tab-1", requests);

    expect(useGuestStore.getState().tab?.guestOrderRequests).toHaveLength(2);
  });

  it("ignores appended requests for a tab that isn't the currently loaded one", () => {
    useGuestStore.setState({ tab: makeTab({ id: "tab-1" }) });
    useGuestStore.getState().appendGuestOrderRequests("some-other-tab", [makeRequest()]);

    expect(useGuestStore.getState().tab?.guestOrderRequests).toHaveLength(0);
  });

  it("updates a request's status to FULFILLED and appends the resulting OrderItem", () => {
    useGuestStore.setState({ tab: makeTab({ guestOrderRequests: [makeRequest({ id: "req-1" })] }) });
    const orderItem: OrderItem = {
      id: "oi-1",
      tabId: "tab-1",
      variantId: "variant-1",
      price: "7.00",
      volumeOzDeducted: 16,
      createdAt: new Date().toISOString(),
    };

    useGuestStore.getState().setGuestOrderRequestStatus("tab-1", "req-1", "FULFILLED", orderItem);

    const state = useGuestStore.getState();
    expect(state.tab?.guestOrderRequests?.[0].status).toBe("FULFILLED");
    expect(state.tab?.guestOrderRequests?.[0].orderItemId).toBe("oi-1");
    expect(state.tab?.orderItems).toHaveLength(1);
  });

  it("updates a request's status to REJECTED without adding an OrderItem", () => {
    useGuestStore.setState({ tab: makeTab({ guestOrderRequests: [makeRequest({ id: "req-1" })] }) });

    useGuestStore.getState().setGuestOrderRequestStatus("tab-1", "req-1", "REJECTED");

    const state = useGuestStore.getState();
    expect(state.tab?.guestOrderRequests?.[0].status).toBe("REJECTED");
    expect(state.tab?.orderItems).toHaveLength(0);
  });

  it("opening and closing the pour modal updates pourModalTapId", () => {
    useGuestStore.getState().openPourModal("tap-1");
    expect(useGuestStore.getState().pourModalTapId).toBe("tap-1");

    useGuestStore.getState().closePourModal();
    expect(useGuestStore.getState().pourModalTapId).toBeNull();
  });

  it("closing checkout also clears the selected tip", () => {
    useGuestStore.getState().setTipSelection({ type: "percent", percent: 20 });
    useGuestStore.getState().openCheckout();
    expect(useGuestStore.getState().checkoutOpen).toBe(true);

    useGuestStore.getState().closeCheckout();
    expect(useGuestStore.getState().checkoutOpen).toBe(false);
    expect(useGuestStore.getState().tipSelection).toBeNull();
  });
});
