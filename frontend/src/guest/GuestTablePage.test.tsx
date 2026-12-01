// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import GuestTablePage from "./GuestTablePage";
import { useGuestStore } from "../store/useGuestStore";
import { guestApi } from "../lib/guestApi";
import { getOfflineQueueService } from "./offlineQueue";
import type { Item, Tab } from "../types";

vi.mock("../lib/guestApi", () => ({
  guestApi: { getMenu: vi.fn(), getTableTab: vi.fn(), startTab: vi.fn(), getFeatureFlags: vi.fn() },
}));

vi.mock("../lib/socket", () => ({
  SOCKET_EVENTS: {
    TAP_VOLUME_CHANGED: "tap:volume_changed",
    GUEST_ORDER_STATUS_CHANGED: "guest_order_status_changed",
    FEATURE_FLAGS_UPDATED: "feature_flags_updated",
  },
  getSocket: () => ({ on: vi.fn(), off: vi.fn() }),
  joinTableRoom: vi.fn(),
}));

vi.mock("./offlineQueue", () => ({
  getOfflineQueueService: vi.fn(),
}));

function openTab(): Tab {
  return {
    id: "tab-1",
    tabName: "Guest",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    orderItems: [],
    guestOrderRequests: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useGuestStore.setState({
    tableNumber: null,
    tab: null,
    taps: [],
    items: [],
    offlineQueueCount: 0,
  });
  vi.mocked(guestApi.getMenu).mockResolvedValue({ taps: [], items: [] });
  vi.mocked(guestApi.getTableTab).mockResolvedValue({ tab: openTab(), tableNumber: 7 });
  vi.mocked(guestApi.getFeatureFlags).mockResolvedValue({
    id: "global",
    tableServiceEnabled: true,
    floorPlanEnabled: true,
    atTableOrderingEnabled: true,
    kitchenEnabled: true,
    kitchenTicketMode: "TABLET",
    kitchenPrinterIp: null,
    flightsEnabled: true,
    crowlersEnabled: true,
    growlersEnabled: true,
    halfPoursEnabled: true,
    quarterPoursEnabled: true,
    tabOpenPolicy: "NAME_ONLY",
    tabOpenPreauthAmount: "50.00",
    kioskCheckoutEnabled: true,
    tipTierLowPercent: 18,
    tipTierMediumPercent: 20,
    tipTierHighPercent: 25,
    signatureRetentionDays: 90,
    bottleDepositEnabled: false,
    bottleDepositAmount: "0.10",
    updatedAt: new Date().toISOString(),
  });
  vi.mocked(getOfflineQueueService).mockReturnValue({
    setHandlers: vi.fn(),
    getQueue: vi.fn().mockResolvedValue([]),
    replayQueue: vi.fn(),
  } as any);
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/table/test-qr-token"]}>
      <Routes>
        <Route path="/table/:qrToken" element={<GuestTablePage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("GuestTablePage QR token handling", () => {
  it("shows the server's error instead of loading forever when the QR token is unknown", async () => {
    vi.mocked(guestApi.getTableTab).mockRejectedValue(new Error("Unknown table QR code."));

    renderPage();

    expect(await screen.findByText("Unknown table QR code.")).toBeInTheDocument();
    expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument();
  });

  it("shows the generic invalid-link message when there's no token in the URL at all", () => {
    render(
      <MemoryRouter initialEntries={["/table/"]}>
        <Routes>
          <Route path="/table/:qrToken?" element={<GuestTablePage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText(/Invalid table link/i)).toBeInTheDocument();
  });

  it("shows an unavailable notice instead of the tab-name form when at-table ordering is off and no tab is open yet", async () => {
    vi.mocked(guestApi.getTableTab).mockResolvedValue({ tab: null, tableNumber: 7 });
    vi.mocked(guestApi.getFeatureFlags).mockResolvedValue({
      id: "global",
      tableServiceEnabled: true,
      floorPlanEnabled: true,
      atTableOrderingEnabled: false,
      kitchenEnabled: true,
      kitchenTicketMode: "TABLET",
      kitchenPrinterIp: null,
    flightsEnabled: true,
    crowlersEnabled: true,
    growlersEnabled: true,
    halfPoursEnabled: true,
    quarterPoursEnabled: true,
    tabOpenPolicy: "NAME_ONLY",
    tabOpenPreauthAmount: "50.00",
    kioskCheckoutEnabled: true,
    tipTierLowPercent: 18,
    tipTierMediumPercent: 20,
    tipTierHighPercent: 25,
    signatureRetentionDays: 90,
    bottleDepositEnabled: false,
    bottleDepositAmount: "0.10",
      updatedAt: new Date().toISOString(),
    });

    renderPage();

    expect(await screen.findByText("At-table ordering is currently unavailable.")).toBeInTheDocument();
  });

  it("does not block an already-open tab, even when at-table ordering is off", async () => {
    vi.mocked(guestApi.getTableTab).mockResolvedValue({ tab: openTab(), tableNumber: 7 });
    vi.mocked(guestApi.getFeatureFlags).mockResolvedValue({
      id: "global",
      tableServiceEnabled: true,
      floorPlanEnabled: true,
      atTableOrderingEnabled: false,
      kitchenEnabled: true,
      kitchenTicketMode: "TABLET",
      kitchenPrinterIp: null,
    flightsEnabled: true,
    crowlersEnabled: true,
    growlersEnabled: true,
    halfPoursEnabled: true,
    quarterPoursEnabled: true,
    tabOpenPolicy: "NAME_ONLY",
    tabOpenPreauthAmount: "50.00",
    kioskCheckoutEnabled: true,
    tipTierLowPercent: 18,
    tipTierMediumPercent: 20,
    tipTierHighPercent: 25,
    signatureRetentionDays: 90,
    bottleDepositEnabled: false,
    bottleDepositAmount: "0.10",
      updatedAt: new Date().toISOString(),
    });

    renderPage();

    await waitFor(() => expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument());
    expect(screen.queryByText("At-table ordering is currently unavailable.")).not.toBeInTheDocument();
  });
});

describe("GuestTablePage merch/food visibility", () => {
  function makeMerchItem(): Item {
    return {
      id: "item-1",
      name: "Taproom Sticker",
      category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001",
      active: true,
      description: "A holographic sticker of our logo.",
      variants: [{ id: "variant-1", itemId: "item-1", name: "Sticker", price: "3.00", volumeOz: null, associatedTapId: null }],
    };
  }

  it("shows non-draft items alongside taps for a guest to order", async () => {
    vi.mocked(guestApi.getMenu).mockResolvedValue({ taps: [], items: [makeMerchItem()] });

    renderPage();
    await waitFor(() => expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument());

    expect(await screen.findByTestId("guest-item-item-1")).toBeInTheDocument();
    expect(screen.getByTestId("guest-item-item-1-description")).toHaveTextContent("A holographic sticker of our logo.");
  });

  it("excludes DRAFT-category items from the item list (draft beer only shows via its tap)", async () => {
    const draftItem: Item = { ...makeMerchItem(), id: "item-draft", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001" };
    vi.mocked(guestApi.getMenu).mockResolvedValue({ taps: [], items: [draftItem] });

    renderPage();
    await waitFor(() => expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument());

    expect(screen.queryByTestId("guest-item-item-draft")).not.toBeInTheDocument();
  });
});

describe("GuestTablePage offline queue banner", () => {
  it("shows no banner when nothing is queued", async () => {
    renderPage();
    await waitFor(() => expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument());

    expect(screen.queryByTestId("offline-queue-banner")).not.toBeInTheDocument();
  });

  it("shows the queued-orders banner once the offline queue reports pending items", async () => {
    renderPage();
    await waitFor(() => expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument());

    useGuestStore.getState().setOfflineQueueCount(2);

    expect(await screen.findByTestId("offline-queue-banner")).toHaveTextContent("2 orders queued");
  });

  it("uses singular phrasing for exactly one queued order", async () => {
    renderPage();
    await waitFor(() => expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument());

    useGuestStore.getState().setOfflineQueueCount(1);

    expect(await screen.findByTestId("offline-queue-banner")).toHaveTextContent("1 order queued");
  });

  it("wires the offline queue's onReplaySuccess handler to append the guest's own tab view", async () => {
    renderPage();
    await waitFor(() => expect(screen.queryByText(/Loading menu/i)).not.toBeInTheDocument());

    const service = vi.mocked(getOfflineQueueService).mock.results[0].value;
    expect(service.setHandlers).toHaveBeenCalledWith(
      expect.objectContaining({ onQueueChanged: expect.any(Function), onReplaySuccess: expect.any(Function) })
    );
  });
});
