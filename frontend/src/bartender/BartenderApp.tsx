// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect } from "react";
import { HeaderBar } from "../components/HeaderBar";
import { PourSizeModal } from "../components/PourSizeModal";
import { FlightBuilderModal } from "../components/FlightBuilderModal";
import { EditDescriptionModal } from "../components/EditDescriptionModal";
import { CashDrawerSetupModal } from "../components/CashDrawerSetupModal";
import { OwnerReportsModal } from "../components/OwnerReportsModal";
import { PricingRulesModal } from "../components/PricingRulesModal";
import { TapSetupModal } from "../components/TapSetupModal";
import { FloorMapModal } from "../components/FloorMapModal";
import { TerminalSetupModal } from "../components/TerminalSetupModal";
import { CheckoutKiosk } from "../components/CheckoutKiosk";
import { PresetToast } from "../layouts/PresetToast";
import { PresetSquare } from "../layouts/PresetSquare";
import { GuestOrderRail } from "./GuestOrderRail";
import { CashDrawerPanel } from "./CashDrawerPanel";
import { SettleCardTipsModal } from "./SettleCardTipsModal";
import { useStore } from "../store/useStore";
import { useTheme } from "../theme/ThemeProvider";
import type { TabStatus } from "../types";
import { api } from "../lib/api";
import { getSocket, joinStaffRoom, SOCKET_EVENTS } from "../lib/socket";

export default function BartenderApp() {
  const { layout } = useTheme();
  const setTaps = useStore((s) => s.setTaps);
  const setItems = useStore((s) => s.setItems);
  const setTabs = useStore((s) => s.setTabs);
  const setServerOnline = useStore((s) => s.setServerOnline);
  const selectTab = useStore((s) => s.selectTab);
  const selectedTabId = useStore((s) => s.selectedTabId);
  const updateTapVolume = useStore((s) => s.updateTapVolume);
  const setTabStatus = useStore((s) => s.setTabStatus);
  const appendOrderItem = useStore((s) => s.appendOrderItem);
  const addTab = useStore((s) => s.addTab);
  const setCurrentCashDrawerSession = useStore((s) => s.setCurrentCashDrawerSession);
  const setFeatureFlags = useStore((s) => s.setFeatureFlags);
  const setTables = useStore((s) => s.setTables);
  const setSeats = useStore((s) => s.setSeats);

  useEffect(() => {
    async function load() {
      const [taps, items, tabsRes, cashSession, featureFlags, tables, seats] = await Promise.all([
        api.getTaps(),
        api.getItems(),
        api.getTabs(),
        api.getCurrentCashDrawerSession().catch(() => null),
        api.getFeatureFlags(),
        api.getTables().catch(() => []), // 403 when table service is off — the map still shows bar seats
        api.getSeats(),
      ]);
      setTaps(taps);
      setItems(items);
      setTabs(tabsRes);
      setCurrentCashDrawerSession(cashSession);
      setFeatureFlags(featureFlags);
      setTables(tables);
      setSeats(seats);
      if (!selectedTabId && tabsRes.length > 0) {
        const firstOpen = tabsRes.find((t) => t.status === "OPEN");
        if (firstOpen) selectTab(firstOpen.id);
      }
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const socket = getSocket();

    function onConnect() {
      setServerOnline(true);
      // Rooms don't survive a reconnect — rejoin every time, not just at mount.
      joinStaffRoom();
    }
    function onDisconnect() {
      setServerOnline(false);
    }
    function onVolumeChanged(payload: { tapId: string; remainingOz: number }) {
      updateTapVolume(payload.tapId, payload.remainingOz);
    }
    function onStatusChanged(payload: { tabId: string; status: TabStatus }) {
      setTabStatus(payload.tabId, payload.status);
    }
    function onOrderItemAdded(payload: { tabId: string; orderItem: Parameters<typeof appendOrderItem>[1] }) {
      appendOrderItem(payload.tabId, payload.orderItem);
    }
    function onTabCreated(payload: { tab: Parameters<typeof addTab>[0] }) {
      addTab(payload.tab);
    }
    function onFeatureFlagsUpdated(payload: Parameters<typeof setFeatureFlags>[0]) {
      setFeatureFlags(payload);
    }
    // A pricing rule changed — simplest correct approach is just
    // re-fetching taps/items (both already server-resolved), same cost
    // as the initial load and rules change rarely enough that refetch-
    // on-event beats trying to patch discount state in place.
    function onPricingRulesUpdated() {
      Promise.all([api.getTaps(), api.getItems()]).then(([taps, items]) => {
        setTaps(taps);
        setItems(items);
      });
    }
    // A tap's pour sizes were set up/changed, or a pour-size toggle
    // flipped — same refetch as onPricingRulesUpdated.
    const onPourSizesUpdated = onPricingRulesUpdated;
    // A table or seat was placed/moved/renamed/removed on the floor map.
    function onFloorPlanUpdated() {
      Promise.all([api.getTables().catch(() => []), api.getSeats()]).then(([tables, seats]) => {
        setTables(tables);
        setSeats(seats);
      });
    }

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on(SOCKET_EVENTS.TAP_VOLUME_CHANGED, onVolumeChanged);
    socket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, onStatusChanged);
    socket.on(SOCKET_EVENTS.ORDER_ITEM_ADDED, onOrderItemAdded);
    socket.on(SOCKET_EVENTS.TAB_CREATED, onTabCreated);
    socket.on(SOCKET_EVENTS.FEATURE_FLAGS_UPDATED, onFeatureFlagsUpdated);
    socket.on(SOCKET_EVENTS.PRICING_RULES_UPDATED, onPricingRulesUpdated);
    socket.on(SOCKET_EVENTS.POUR_SIZES_UPDATED, onPourSizesUpdated);
    socket.on(SOCKET_EVENTS.FLOOR_PLAN_UPDATED, onFloorPlanUpdated);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off(SOCKET_EVENTS.TAP_VOLUME_CHANGED, onVolumeChanged);
      socket.off(SOCKET_EVENTS.TAB_STATUS_CHANGED, onStatusChanged);
      socket.off(SOCKET_EVENTS.ORDER_ITEM_ADDED, onOrderItemAdded);
      socket.off(SOCKET_EVENTS.TAB_CREATED, onTabCreated);
      socket.off(SOCKET_EVENTS.FEATURE_FLAGS_UPDATED, onFeatureFlagsUpdated);
      socket.off(SOCKET_EVENTS.PRICING_RULES_UPDATED, onPricingRulesUpdated);
      socket.off(SOCKET_EVENTS.POUR_SIZES_UPDATED, onPourSizesUpdated);
      socket.off(SOCKET_EVENTS.FLOOR_PLAN_UPDATED, onFloorPlanUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex h-screen flex-col bg-[var(--pos-bg)] text-[var(--pos-text)]">
      <HeaderBar />
      <GuestOrderRail />
      {layout === "square" ? <PresetSquare /> : <PresetToast />}
      <PourSizeModal />
      <FlightBuilderModal />
      <EditDescriptionModal />
      <CashDrawerSetupModal />
      <CashDrawerPanel />
      <SettleCardTipsModal />
      <OwnerReportsModal />
      <PricingRulesModal />
      <TapSetupModal />
      <FloorMapModal />
      <TerminalSetupModal />
      <CheckoutKiosk />
    </div>
  );
}
