// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { create } from "zustand";
import type { CashDrawerSession, Item, ItemCategory, OrderItem, RestaurantTable, Seat, Tab, Tap, VenueFeatureFlags } from "../types";

export const MAX_FLIGHT_SELECTIONS = 4;

interface AppState {
  serverOnline: boolean;
  taps: Tap[];
  items: Item[];
  tabs: Tab[];
  /** The venue's physical tables, for the floor map / table-service handheld's table picker. */
  tables: RestaurantTable[];
  /** The venue's bar seats, for the floor map. */
  seats: Seat[];
  selectedTabId: string | null;
  activeCategory: ItemCategory;

  pourSizeTapId: string | null;
  flightBuilderOpen: boolean;
  flightSelectedTapIds: string[];
  toastImportOpen: boolean;
  editTapId: string | null;
  editItemId: string | null;
  cashDrawerSetupOpen: boolean;
  cashDrawerPanelOpen: boolean;
  /** The standalone card-tip settlement worklist (dual-receipt checkout's written-in tips) — deliberately independent of cashDrawerPanelOpen/the till's open-close cycle, see SettleCardTipsModal.tsx's doc comment. */
  settleCardTipsOpen: boolean;
  ownerReportsOpen: boolean;
  pricingRulesOpen: boolean;
  taxCategoriesOpen: boolean;
  tapSetupOpen: boolean;
  floorPlanSetupOpen: boolean;
  /** The staff-facing floor map viewer (open/find a tab) — separate from floorPlanSetupOpen, which is the owner-facing editor. */
  floorMapOpen: boolean;
  /** The active checkout-kiosk session (customer-facing tip+signature flow), or null when not running — set by ActiveBillSidebar/TableTabView's handleCharge once the preauth for a kiosk-eligible card charge succeeds. subtotal (pre-tax) is carried separately from chargeableTotal (subtotal+tax) because tip-tier percentages are suggested against the pre-tax subtotal — the industry-standard convention (Toast/Square/Clover), avoiding "tipping on tax" — while chargeableTotal is what's actually captured. */
  kioskCheckout: { tabId: string; chargeableTotal: number; subtotal: number } | null;
  /** The venue's one shared till session, or null if none is open — kept in the store so HeaderBar/CashDrawerPanel/ActiveBillSidebar all see the same live state without each re-fetching it. */
  currentCashDrawerSession: CashDrawerSession | null;
  /** Venue operating-mode toggles — null until fetched, so consumers can tell "not loaded yet" from "loaded and enabled." */
  featureFlags: VenueFeatureFlags | null;

  setServerOnline: (online: boolean) => void;
  setTaps: (taps: Tap[]) => void;
  setItems: (items: Item[]) => void;
  setTabs: (tabs: Tab[]) => void;
  setTables: (tables: RestaurantTable[]) => void;
  setSeats: (seats: Seat[]) => void;
  selectTab: (tabId: string | null) => void;
  setActiveCategory: (category: ItemCategory) => void;

  updateTapVolume: (tapId: string, remainingOz: number) => void;
  setTabStatus: (tabId: string, status: Tab["status"]) => void;
  appendOrderItem: (tabId: string, orderItem: OrderItem) => void;
  /** Replaces one tab wholesale with an authoritative copy from the server — used after void/checkout/refund responses, which return the full (or a specific piece of the) tab rather than just a status flag. */
  updateTab: (tab: Tab) => void;
  /** Appends a newly-created tab, from this station's own POST /api/tabs response or another station's tab:created broadcast. A no-op if the tab is already present, since the opening station receives both. */
  addTab: (tab: Tab) => void;
  /** Patches one tap's fields locally after a successful PATCH /api/taps/:id (e.g. description/internalNotes). */
  updateTapFields: (tap: Tap) => void;
  /** Patches one item's fields locally after a successful PATCH /api/items/:id. */
  updateItemFields: (item: Item) => void;

  openPourSizeModal: (tapId: string) => void;
  closePourSizeModal: () => void;

  openFlightBuilder: () => void;
  closeFlightBuilder: () => void;
  toggleFlightBeer: (tapId: string) => void;

  openToastImport: () => void;
  closeToastImport: () => void;

  openEditTap: (tapId: string) => void;
  closeEditTap: () => void;
  openEditItem: (itemId: string) => void;
  closeEditItem: () => void;

  openCashDrawerSetup: () => void;
  closeCashDrawerSetup: () => void;
  openCashDrawerPanel: () => void;
  closeCashDrawerPanel: () => void;
  openSettleCardTips: () => void;
  closeSettleCardTips: () => void;
  setCurrentCashDrawerSession: (session: CashDrawerSession | null) => void;
  setFeatureFlags: (flags: VenueFeatureFlags) => void;

  openOwnerReports: () => void;
  closeOwnerReports: () => void;

  openPricingRules: () => void;
  closePricingRules: () => void;
  openTaxCategories: () => void;
  closeTaxCategories: () => void;
  openTapSetup: () => void;
  closeTapSetup: () => void;
  openFloorPlanSetup: () => void;
  closeFloorPlanSetup: () => void;
  openFloorMap: () => void;
  closeFloorMap: () => void;
  openKioskCheckout: (tabId: string, chargeableTotal: number, subtotal: number) => void;
  closeKioskCheckout: () => void;
}

export const useStore = create<AppState>((set) => ({
  serverOnline: false,
  taps: [],
  items: [],
  tabs: [],
  tables: [],
  seats: [],
  selectedTabId: null,
  activeCategory: "DRAFT",

  pourSizeTapId: null,
  flightBuilderOpen: false,
  flightSelectedTapIds: [],
  toastImportOpen: false,
  editTapId: null,
  editItemId: null,
  cashDrawerSetupOpen: false,
  cashDrawerPanelOpen: false,
  settleCardTipsOpen: false,
  ownerReportsOpen: false,
  pricingRulesOpen: false,
  taxCategoriesOpen: false,
  tapSetupOpen: false,
  floorPlanSetupOpen: false,
  floorMapOpen: false,
  kioskCheckout: null,
  currentCashDrawerSession: null,
  featureFlags: null,

  setServerOnline: (online) => set({ serverOnline: online }),
  setTaps: (taps) => set({ taps }),
  setItems: (items) => set({ items }),
  setTabs: (tabs) => set({ tabs }),
  setTables: (tables) => set({ tables }),
  setSeats: (seats) => set({ seats }),
  selectTab: (tabId) => set({ selectedTabId: tabId }),
  setActiveCategory: (category) => set({ activeCategory: category }),

  updateTapVolume: (tapId, remainingOz) =>
    set((state) => ({
      taps: state.taps.map((t) => (t.id === tapId ? { ...t, remainingOz } : t)),
    })),

  setTabStatus: (tabId, status) =>
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, status } : t)),
    })),

  appendOrderItem: (tabId, orderItem) =>
    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId ? { ...t, orderItems: [...t.orderItems, orderItem] } : t
      ),
    })),

  updateTab: (tab) =>
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tab.id ? tab : t)),
    })),

  // Guarded against an id already present — a real-time TAB_CREATED
  // event replaying after a reconnect (or racing a local optimistic
  // add) must not duplicate the row, unlike the two existing callers
  // (staff opening their own new tab), which are always genuinely new.
  addTab: (tab) =>
    set((state) => (state.tabs.some((t) => t.id === tab.id) ? state : { tabs: [...state.tabs, tab] })),

  updateTapFields: (tap) =>
    set((state) => ({
      taps: state.taps.map((t) => (t.id === tap.id ? tap : t)),
    })),

  updateItemFields: (item) =>
    set((state) => ({
      items: state.items.map((i) => (i.id === item.id ? item : i)),
    })),

  openPourSizeModal: (tapId) => set({ pourSizeTapId: tapId }),
  closePourSizeModal: () => set({ pourSizeTapId: null }),

  openFlightBuilder: () => set({ flightBuilderOpen: true, flightSelectedTapIds: [] }),
  closeFlightBuilder: () => set({ flightBuilderOpen: false, flightSelectedTapIds: [] }),

  toggleFlightBeer: (tapId) =>
    set((state) => {
      const isSelected = state.flightSelectedTapIds.includes(tapId);
      if (isSelected) {
        return { flightSelectedTapIds: state.flightSelectedTapIds.filter((id) => id !== tapId) };
      }
      if (state.flightSelectedTapIds.length >= MAX_FLIGHT_SELECTIONS) {
        return {};
      }
      return { flightSelectedTapIds: [...state.flightSelectedTapIds, tapId] };
    }),

  openToastImport: () => set({ toastImportOpen: true }),
  closeToastImport: () => set({ toastImportOpen: false }),

  openEditTap: (tapId) => set({ editTapId: tapId }),
  closeEditTap: () => set({ editTapId: null }),
  openEditItem: (itemId) => set({ editItemId: itemId }),
  closeEditItem: () => set({ editItemId: null }),

  openCashDrawerSetup: () => set({ cashDrawerSetupOpen: true }),
  closeCashDrawerSetup: () => set({ cashDrawerSetupOpen: false }),
  openCashDrawerPanel: () => set({ cashDrawerPanelOpen: true }),
  closeCashDrawerPanel: () => set({ cashDrawerPanelOpen: false }),
  openSettleCardTips: () => set({ settleCardTipsOpen: true }),
  closeSettleCardTips: () => set({ settleCardTipsOpen: false }),
  setCurrentCashDrawerSession: (session) => set({ currentCashDrawerSession: session }),
  setFeatureFlags: (flags) => set({ featureFlags: flags }),

  openOwnerReports: () => set({ ownerReportsOpen: true }),
  closeOwnerReports: () => set({ ownerReportsOpen: false }),

  openPricingRules: () => set({ pricingRulesOpen: true }),
  closePricingRules: () => set({ pricingRulesOpen: false }),
  openTaxCategories: () => set({ taxCategoriesOpen: true }),
  closeTaxCategories: () => set({ taxCategoriesOpen: false }),
  openTapSetup: () => set({ tapSetupOpen: true }),
  closeTapSetup: () => set({ tapSetupOpen: false }),
  openFloorPlanSetup: () => set({ floorPlanSetupOpen: true }),
  closeFloorPlanSetup: () => set({ floorPlanSetupOpen: false }),
  openFloorMap: () => set({ floorMapOpen: true }),
  closeFloorMap: () => set({ floorMapOpen: false }),
  openKioskCheckout: (tabId, chargeableTotal, subtotal) => set({ kioskCheckout: { tabId, chargeableTotal, subtotal } }),
  closeKioskCheckout: () => set({ kioskCheckout: null }),
}));
