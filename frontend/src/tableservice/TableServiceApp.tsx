// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { CircleDot } from "lucide-react";
import { TableGrid } from "./TableGrid";
import { TableTabView } from "./TableTabView";
import { PourSizeModal } from "../components/PourSizeModal";
import { FloorMap } from "../components/FloorMap";
import { TerminalSetupModal } from "../components/TerminalSetupModal";
import { CheckoutKiosk } from "../components/CheckoutKiosk";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { getSocket, joinStaffRoom, SOCKET_EVENTS } from "../lib/socket";
import type { TabStatus } from "../types";

/**
 * Handheld table-service view — a second, mobile-first frontend over the
 * exact same client-side state BartenderApp uses (same useStore, same
 * api.ts, same "staff" Socket.io room), not a fork of it: a cash sale
 * rung up here shows on the bartender rail live, and vice versa. See
 * ARCHITECTURE.md's "Handheld table service" section for the two small
 * backend gaps this closed (a staff-openable table-linked tab, and an
 * ungated staff table list) and what's deliberately out of scope (e.g.
 * split-checkout tableside, matching the same call-out for cash tender).
 */
export default function TableServiceApp() {
  const setTaps = useStore((s) => s.setTaps);
  const setItems = useStore((s) => s.setItems);
  const setTabs = useStore((s) => s.setTabs);
  const setTables = useStore((s) => s.setTables);
  const setServerOnline = useStore((s) => s.setServerOnline);
  const serverOnline = useStore((s) => s.serverOnline);
  const updateTapVolume = useStore((s) => s.updateTapVolume);
  const setTabStatus = useStore((s) => s.setTabStatus);
  const appendOrderItem = useStore((s) => s.appendOrderItem);
  const addTab = useStore((s) => s.addTab);
  const tabs = useStore((s) => s.tabs);
  const tables = useStore((s) => s.tables);
  const featureFlags = useStore((s) => s.featureFlags);
  const setFeatureFlags = useStore((s) => s.setFeatureFlags);

  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(null);

  useEffect(() => {
    async function load() {
      const [taps, items, tabsRes, tables, flags] = await Promise.all([
        api.getTaps(),
        api.getItems(),
        api.getTabs(),
        api.getTables().catch(() => []), // 403 when table service is off — the flags fetch below still tells us why
        api.getFeatureFlags(),
      ]);
      setTaps(taps);
      setItems(items);
      setTabs(tabsRes);
      setTables(tables);
      setFeatureFlags(flags);
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const socket = getSocket();

    function onConnect() {
      setServerOnline(true);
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
    function onPricingRulesUpdated() {
      Promise.all([api.getTaps(), api.getItems()]).then(([taps, items]) => {
        setTaps(taps);
        setItems(items);
      });
    }
    const onPourSizesUpdated = onPricingRulesUpdated;
    function onFloorPlanUpdated() {
      api.getTables().then(setTables).catch(() => {});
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

  const openTab = selectedTableNumber !== null ? tabs.find((t) => t.tableNumber === selectedTableNumber && t.status === "OPEN") : undefined;
  // Falls back to the flat TableGrid list until a manager has placed at
  // least one table on the map in Floor Plan Setup — see FloorMap.tsx.
  const hasFloorPlan = tables.some((t) => t.posRow != null && t.posCol != null);

  if (featureFlags && !featureFlags.tableServiceEnabled) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-[var(--pos-bg)] p-6 text-center text-[var(--pos-text)]">
        <p className="text-lg font-bold">Table service is currently disabled.</p>
        <p className="mt-1 text-sm text-[var(--pos-text-muted)]">Ask a manager to turn it back on in Manager Settings.</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[var(--pos-bg)] text-[var(--pos-text)]">
      {selectedTableNumber === null || !openTab ? (
        <>
          <header className="flex items-center gap-2 border-b border-[var(--pos-surface-border)] px-3 py-2">
            <CircleDot size={14} data-testid="server-status-dot" className={serverOnline ? "text-[var(--pos-success)]" : "text-[var(--pos-danger)]"} />
            <span className="font-bold text-[var(--pos-text)]">Table Service</span>
          </header>
          {hasFloorPlan ? (
            <FloorMap tables={tables} onTabReady={(tab) => setSelectedTableNumber(tab.tableNumber!)} />
          ) : (
            <TableGrid onSelectTable={setSelectedTableNumber} />
          )}
        </>
      ) : (
        <TableTabView tab={openTab} tableNumber={selectedTableNumber} onBack={() => setSelectedTableNumber(null)} />
      )}
      <PourSizeModal />
      <TerminalSetupModal />
      <CheckoutKiosk />
    </div>
  );
}
