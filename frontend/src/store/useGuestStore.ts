// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { create } from "zustand";
import type { GuestOrderRequestStatus, Item, OrderItem, Tab, Tap, VenueFeatureFlags } from "../types";
import type { TipSelection } from "../lib/guestApi";

interface GuestState {
  serverOnline: boolean;
  /** The owner's brewery name (Manager Settings -> Receipts & Printer), from the menu response. */
  breweryName: string;
  tableNumber: number | null;
  tab: Tab | null;
  taps: Tap[];
  items: Item[];
  /** Venue operating-mode toggles — null until fetched. Needed for bottle-deposit-aware billing (GuestCheckoutModal.tsx); GuestTablePage.tsx already fetches this for atTableOrderingEnabled, just wasn't stored before. */
  featureFlags: VenueFeatureFlags | null;

  pourModalTapId: string | null;
  checkoutOpen: boolean;
  tipSelection: TipSelection | null;
  /** Orders waiting in the offline queue (Wi-Fi drop) to be sent once the connection to taproom.local comes back. */
  offlineQueueCount: number;

  setServerOnline: (online: boolean) => void;
  setOfflineQueueCount: (count: number) => void;
  setTableNumber: (tableNumber: number | null) => void;
  setBreweryName: (breweryName: string) => void;
  setTab: (tab: Tab | null) => void;
  setTaps: (taps: Tap[]) => void;
  setItems: (items: Item[]) => void;
  setFeatureFlags: (flags: VenueFeatureFlags) => void;

  openPourModal: (tapId: string) => void;
  closePourModal: () => void;
  openCheckout: () => void;
  closeCheckout: () => void;
  setTipSelection: (tip: TipSelection | null) => void;

  updateTapVolume: (tapId: string, remainingOz: number) => void;
  appendGuestOrderRequests: (tabId: string, requests: Tab["guestOrderRequests"]) => void;
  setGuestOrderRequestStatus: (
    tabId: string,
    requestId: string,
    status: GuestOrderRequestStatus,
    orderItem?: OrderItem
  ) => void;
}

export const useGuestStore = create<GuestState>((set) => ({
  serverOnline: false,
  breweryName: "",
  tableNumber: null,
  tab: null,
  taps: [],
  items: [],
  featureFlags: null,

  pourModalTapId: null,
  checkoutOpen: false,
  tipSelection: null,
  offlineQueueCount: 0,

  setServerOnline: (online) => set({ serverOnline: online }),
  setBreweryName: (breweryName) => set({ breweryName }),
  setOfflineQueueCount: (count) => set({ offlineQueueCount: count }),
  setTableNumber: (tableNumber) => set({ tableNumber }),
  setTab: (tab) => set({ tab }),
  setTaps: (taps) => set({ taps }),
  setItems: (items) => set({ items }),
  setFeatureFlags: (flags) => set({ featureFlags: flags }),

  openPourModal: (tapId) => set({ pourModalTapId: tapId }),
  closePourModal: () => set({ pourModalTapId: null }),
  openCheckout: () => set({ checkoutOpen: true }),
  closeCheckout: () => set({ checkoutOpen: false, tipSelection: null }),
  setTipSelection: (tip) => set({ tipSelection: tip }),

  updateTapVolume: (tapId, remainingOz) =>
    set((state) => ({
      taps: state.taps.map((t) => (t.id === tapId ? { ...t, remainingOz } : t)),
    })),

  appendGuestOrderRequests: (tabId, requests) =>
    set((state) => {
      if (!state.tab || state.tab.id !== tabId || !requests) return {};
      return {
        tab: {
          ...state.tab,
          guestOrderRequests: [...(state.tab.guestOrderRequests ?? []), ...requests],
        },
      };
    }),

  setGuestOrderRequestStatus: (tabId, requestId, status, orderItem) =>
    set((state) => {
      if (!state.tab || state.tab.id !== tabId) return {};
      const guestOrderRequests = (state.tab.guestOrderRequests ?? []).map((r) =>
        r.id === requestId ? { ...r, status, orderItemId: orderItem?.id ?? r.orderItemId } : r
      );
      const orderItems =
        status === "FULFILLED" && orderItem
          ? [...state.tab.orderItems, orderItem]
          : state.tab.orderItems;
      return { tab: { ...state.tab, guestOrderRequests, orderItems } };
    }),
}));
