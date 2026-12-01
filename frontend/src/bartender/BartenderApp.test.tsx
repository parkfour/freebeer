// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, act, waitFor } from "@testing-library/react";
import BartenderApp from "./BartenderApp";
import { api } from "../lib/api";
import { joinStaffRoom } from "../lib/socket";
import { useStore } from "../store/useStore";
import type { Tab, Tap } from "../types";

// These tests cover the bartender station's live-update wiring: every
// socket event must land in the store without a page refresh. Two bugs
// here (a new guest tab and a closed tab not showing until reload) went
// unnoticed because nothing exercised this file at all.
const fakeSocket = vi.hoisted(() => {
  const handlers = new Map<string, Set<(payload?: unknown) => void>>();
  return {
    on: (event: string, h: (payload?: unknown) => void) => void (handlers.get(event) ?? handlers.set(event, new Set()).get(event)!).add(h),
    off: (event: string, h: (payload?: unknown) => void) => void handlers.get(event)?.delete(h),
    fire: (event: string, payload?: unknown) => handlers.get(event)?.forEach((h) => h(payload)),
    listenerCount: () => [...handlers.values()].reduce((n, s) => n + s.size, 0),
    reset: () => handlers.clear(),
  };
});

vi.mock("../lib/socket", async (importActual) => ({
  SOCKET_EVENTS: (await importActual<typeof import("../lib/socket")>()).SOCKET_EVENTS,
  getSocket: () => fakeSocket,
  joinStaffRoom: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    getTaps: vi.fn(),
    getItems: vi.fn(),
    getTabs: vi.fn(),
    getCurrentCashDrawerSession: vi.fn(),
    getFeatureFlags: vi.fn(),
    getTables: vi.fn(),
    getSeats: vi.fn(),
  },
}));

vi.mock("../theme/ThemeProvider", () => ({ useTheme: () => ({ layout: "toast" }) }));

// The station's children have their own tests; stubbing them keeps this
// file about the wiring alone.
vi.mock("../components/HeaderBar", () => ({ HeaderBar: () => null }));
vi.mock("../components/PourSizeModal", () => ({ PourSizeModal: () => null }));
vi.mock("../components/FlightBuilderModal", () => ({ FlightBuilderModal: () => null }));
vi.mock("../components/EditDescriptionModal", () => ({ EditDescriptionModal: () => null }));
vi.mock("../components/CashDrawerSetupModal", () => ({ CashDrawerSetupModal: () => null }));
vi.mock("../components/OwnerReportsModal", () => ({ OwnerReportsModal: () => null }));
vi.mock("../components/PricingRulesModal", () => ({ PricingRulesModal: () => null }));
vi.mock("../components/TapSetupModal", () => ({ TapSetupModal: () => null }));
vi.mock("../components/FloorMapModal", () => ({ FloorMapModal: () => null }));
vi.mock("../components/TerminalSetupModal", () => ({ TerminalSetupModal: () => null }));
vi.mock("../components/CheckoutKiosk", () => ({ CheckoutKiosk: () => null }));
vi.mock("../layouts/PresetToast", () => ({ PresetToast: () => null }));
vi.mock("../layouts/PresetSquare", () => ({ PresetSquare: () => null }));
vi.mock("./GuestOrderRail", () => ({ GuestOrderRail: () => null }));
vi.mock("./CashDrawerPanel", () => ({ CashDrawerPanel: () => null }));
vi.mock("./SettleCardTipsModal", () => ({ SettleCardTipsModal: () => null }));

function tab(overrides: Partial<Tab> = {}): Tab {
  return { id: "tab-1", tabName: "Table 5", status: "OPEN", openedAt: "", closedAt: null, orderItems: [], ...overrides };
}
const tap = { id: "tap-1", tapNumber: 1, remainingOz: 1000 } as Tap;
const initialState = useStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  fakeSocket.reset();
  useStore.setState(initialState, true);
  vi.mocked(api.getTaps).mockResolvedValue([tap]);
  vi.mocked(api.getItems).mockResolvedValue([]);
  vi.mocked(api.getTabs).mockResolvedValue([tab({ id: "tab-closed", status: "PAID" }), tab()]);
  vi.mocked(api.getCurrentCashDrawerSession).mockResolvedValue(null);
  vi.mocked(api.getFeatureFlags).mockResolvedValue({ atTableOrderingEnabled: true } as never);
  vi.mocked(api.getTables).mockResolvedValue([]);
  vi.mocked(api.getSeats).mockResolvedValue([]);
});

async function renderLoaded() {
  const utils = render(<BartenderApp />);
  await waitFor(() => expect(useStore.getState().tabs).toHaveLength(2));
  return utils;
}

const tabById = (id: string) => useStore.getState().tabs.find((t) => t.id === id);

describe("BartenderApp", () => {
  it("loads the station's data and selects the first open tab", async () => {
    await renderLoaded();
    expect(useStore.getState().taps).toEqual([tap]);
    expect(useStore.getState().selectedTabId).toBe("tab-1");
  });

  it("still loads when table service is off and GET /tables is refused", async () => {
    vi.mocked(api.getTables).mockRejectedValue(new Error("403"));
    await renderLoaded();
    expect(useStore.getState().tables).toEqual([]);
  });

  it("joins the staff room on every (re)connect and tracks online state", async () => {
    await renderLoaded();

    act(() => fakeSocket.fire("connect"));
    expect(useStore.getState().serverOnline).toBe(true);
    act(() => fakeSocket.fire("disconnect"));
    expect(useStore.getState().serverOnline).toBe(false);
    act(() => fakeSocket.fire("connect"));

    expect(joinStaffRoom).toHaveBeenCalledTimes(2);
    expect(useStore.getState().serverOnline).toBe(true);
  });

  it("shows a tab opened elsewhere (e.g. a guest's QR code) without a refresh", async () => {
    await renderLoaded();
    act(() => fakeSocket.fire("tab:created", { tab: tab({ id: "tab-guest", tabName: "Guest at T7" }) }));
    expect(tabById("tab-guest")?.tabName).toBe("Guest at T7");
  });

  it("marks a tab closed elsewhere (e.g. guest checkout) without a refresh", async () => {
    await renderLoaded();
    act(() => fakeSocket.fire("tab:status_changed", { tabId: "tab-1", status: "PAID" }));
    expect(tabById("tab-1")?.status).toBe("PAID");
  });

  it("appends an order item rung up at another station", async () => {
    await renderLoaded();
    const orderItem = { id: "oi-1", tabId: "tab-1", variantId: "v-1", price: "7.00", volumeOzDeducted: 16, createdAt: "" };
    act(() => fakeSocket.fire("order:item_added", { tabId: "tab-1", orderItem }));
    expect(tabById("tab-1")?.orderItems).toEqual([orderItem]);
  });

  it("updates a tap's remaining volume from the scale", async () => {
    await renderLoaded();
    act(() => fakeSocket.fire("tap:volume_changed", { tapId: "tap-1", remainingOz: 480 }));
    expect(useStore.getState().taps[0].remainingOz).toBe(480);
  });

  it("applies feature-flag changes live", async () => {
    await renderLoaded();
    act(() => fakeSocket.fire("feature_flags_updated", { atTableOrderingEnabled: false }));
    expect(useStore.getState().featureFlags).toEqual({ atTableOrderingEnabled: false });
  });

  it.each(["pricing_rules_updated", "pour_sizes_updated"])("re-fetches taps and items on %s", async (event) => {
    await renderLoaded();
    const repriced = { ...tap, remainingOz: 1 };
    vi.mocked(api.getTaps).mockResolvedValue([repriced]);

    act(() => fakeSocket.fire(event));

    await waitFor(() => expect(useStore.getState().taps).toEqual([repriced]));
    expect(api.getItems).toHaveBeenCalledTimes(2);
  });

  it("re-fetches tables and seats when the floor plan changes", async () => {
    await renderLoaded();
    const seat = { id: "seat-1" };
    vi.mocked(api.getSeats).mockResolvedValue([seat] as never);

    act(() => fakeSocket.fire("floor_plan_updated"));

    await waitFor(() => expect(useStore.getState().seats).toEqual([seat]));
    expect(api.getTables).toHaveBeenCalledTimes(2);
  });

  it("removes every socket listener on unmount", async () => {
    const { unmount } = await renderLoaded();
    expect(fakeSocket.listenerCount()).toBeGreaterThan(0);
    unmount();
    expect(fakeSocket.listenerCount()).toBe(0);
  });
});
