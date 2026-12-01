// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { GuestHeader } from "./GuestHeader";
import { GuestTapCard } from "./GuestTapCard";
import { GuestItemCard } from "./GuestItemCard";
import { GuestOrderStatusList } from "./GuestOrderStatusList";
import { GuestPourModal } from "./GuestPourModal";
import { GuestCheckoutModal } from "./GuestCheckoutModal";
import { useGuestStore } from "../store/useGuestStore";
import { guestApi } from "../lib/guestApi";
import { getSocket, joinTableRoom, SOCKET_EVENTS } from "../lib/socket";
import { getOfflineQueueService } from "./offlineQueue";
import type { OrderItem } from "../types";

export default function GuestTablePage() {
  const params = useParams<{ qrToken: string }>();
  const qrToken = params.qrToken;

  const setTableNumber = useGuestStore((s) => s.setTableNumber);
  const setTaps = useGuestStore((s) => s.setTaps);
  const setItems = useGuestStore((s) => s.setItems);
  const setTab = useGuestStore((s) => s.setTab);
  const setFeatureFlags = useGuestStore((s) => s.setFeatureFlags);
  const setServerOnline = useGuestStore((s) => s.setServerOnline);
  const updateTapVolume = useGuestStore((s) => s.updateTapVolume);
  const setGuestOrderRequestStatus = useGuestStore((s) => s.setGuestOrderRequestStatus);
  const appendGuestOrderRequests = useGuestStore((s) => s.appendGuestOrderRequests);
  const setOfflineQueueCount = useGuestStore((s) => s.setOfflineQueueCount);
  const taps = useGuestStore((s) => s.taps);
  const items = useGuestStore((s) => s.items);
  const tab = useGuestStore((s) => s.tab);
  const offlineQueueCount = useGuestStore((s) => s.offlineQueueCount);

  const [loading, setLoading] = useState(true);
  const [tabNameInput, setTabNameInput] = useState("");
  const [starting, setStarting] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  // Defaults true so there's no disabled-notice flash before the fetch
  // resolves — matches how ordering has always behaved until proven off.
  const [atTableOrderingEnabled, setAtTableOrderingEnabled] = useState(true);

  useEffect(() => {
    if (!qrToken) return;
    async function load() {
      try {
        const [menu, tabRes, flags] = await Promise.all([guestApi.getMenu(), guestApi.getTableTab(qrToken!), guestApi.getFeatureFlags()]);
        setTaps(menu.taps);
        setItems(menu.items);
        useGuestStore.getState().setBreweryName(menu.breweryName ?? "");
        setTab(tabRes.tab);
        setTableNumber(tabRes.tableNumber);
        setAtTableOrderingEnabled(flags.atTableOrderingEnabled);
        setFeatureFlags(flags);
      } catch (err) {
        setLinkError(err instanceof Error ? err.message : "This table link isn't valid.");
      } finally {
        setLoading(false);
      }
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrToken]);

  useEffect(() => {
    const offlineQueue = getOfflineQueueService();
    offlineQueue.setHandlers({
      onQueueChanged: (queue) => setOfflineQueueCount(queue.length),
      onReplaySuccess: (item, result) => appendGuestOrderRequests(item.tabId, result),
    });
    offlineQueue.getQueue().then((queue) => setOfflineQueueCount(queue.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const socket = getSocket();

    function onConnect() {
      setServerOnline(true);
      // Rooms don't survive a reconnect — rejoin every time, not just at
      // mount (this effect only runs once, but "connect" can fire again
      // after a real disconnect/reconnect, e.g. a Wi-Fi drop).
      if (qrToken) joinTableRoom(qrToken);
      // The connection to taproom.local just (re)established — this is
      // exactly the signal an offline queue needs, more accurate than
      // the browser's own online/offline events (which only know about
      // raw network reachability, not whether *this app's server*
      // specifically is reachable).
      getOfflineQueueService().replayQueue();
    }
    function onDisconnect() {
      setServerOnline(false);
    }
    function onVolumeChanged(payload: { tapId: string; remainingOz: number }) {
      updateTapVolume(payload.tapId, payload.remainingOz);
    }
    function onGuestStatusChanged(payload: {
      tabId: string;
      requestId: string;
      status: "PENDING" | "FULFILLED" | "REJECTED";
      orderItem?: OrderItem;
    }) {
      setGuestOrderRequestStatus(payload.tabId, payload.requestId, payload.status, payload.orderItem);
    }

    function onFeatureFlagsUpdated(payload: { atTableOrderingEnabled: boolean }) {
      setAtTableOrderingEnabled(payload.atTableOrderingEnabled);
    }
    function onPricingRulesUpdated() {
      guestApi.getMenu().then((menu) => {
        setTaps(menu.taps);
        setItems(menu.items);
      });
    }
    const onPourSizesUpdated = onPricingRulesUpdated;

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on(SOCKET_EVENTS.TAP_VOLUME_CHANGED, onVolumeChanged);
    socket.on(SOCKET_EVENTS.GUEST_ORDER_STATUS_CHANGED, onGuestStatusChanged);
    socket.on(SOCKET_EVENTS.FEATURE_FLAGS_UPDATED, onFeatureFlagsUpdated);
    socket.on(SOCKET_EVENTS.PRICING_RULES_UPDATED, onPricingRulesUpdated);
    socket.on(SOCKET_EVENTS.POUR_SIZES_UPDATED, onPourSizesUpdated);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off(SOCKET_EVENTS.TAP_VOLUME_CHANGED, onVolumeChanged);
      socket.off(SOCKET_EVENTS.GUEST_ORDER_STATUS_CHANGED, onGuestStatusChanged);
      socket.off(SOCKET_EVENTS.FEATURE_FLAGS_UPDATED, onFeatureFlagsUpdated);
      socket.off(SOCKET_EVENTS.PRICING_RULES_UPDATED, onPricingRulesUpdated);
      socket.off(SOCKET_EVENTS.POUR_SIZES_UPDATED, onPourSizesUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleStartTab() {
    if (!tabNameInput.trim() || !qrToken) return;
    setStarting(true);
    try {
      const res = await guestApi.startTab(qrToken, tabNameInput.trim());
      setTab(res.tab);
    } catch (err) {
      // At-table ordering just got turned off — don't silently retry the
      // GET (that used to always mean "someone else opened it"; now it
      // can also mean this failed for an unrelated reason). Flipping this
      // flag re-renders straight into the blocking notice below.
      if (err instanceof Error && /currently unavailable/i.test(err.message)) {
        setAtTableOrderingEnabled(false);
        return;
      }
      // Someone else may have just opened a tab at this table — re-check.
      const res = await guestApi.getTableTab(qrToken);
      setTab(res.tab);
    } finally {
      setStarting(false);
    }
  }

  if (!qrToken || linkError) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--pos-bg)] p-6 text-center text-[var(--pos-text-muted)]">
        {linkError ?? "Invalid table link. Please scan your table's QR code again."}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--pos-bg)] text-[var(--pos-text-muted)]">
        Loading menu...
      </div>
    );
  }

  // Only blocks the "no tab yet" entry point — a tab already open before
  // ordering got turned off keeps working (checkout isn't gated by this
  // flag), and submitting more items from it surfaces the same
  // "currently unavailable" error inline where the guest tapped
  // (GuestTapCard/GuestItemCard's existing error handling).
  if (!tab && !atTableOrderingEnabled) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-[var(--pos-bg)] p-6 text-center text-[var(--pos-text)]">
        <p className="text-lg font-bold">At-table ordering is currently unavailable.</p>
        <p className="mt-1 text-sm text-[var(--pos-text-muted)]">Please order at the bar.</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--pos-bg)] text-[var(--pos-text)]">
      <GuestHeader />

      {offlineQueueCount > 0 && (
        <div
          data-testid="offline-queue-banner"
          className="bg-amber-500/20 px-4 py-2 text-center text-sm font-semibold text-[var(--pos-warning)]"
        >
          {offlineQueueCount} order{offlineQueueCount === 1 ? "" : "s"} queued — will send once you're back online.
        </div>
      )}

      {!tab && (
        <div className="p-4">
          <p className="mb-3 text-sm text-[var(--pos-text-muted)]">Start a tab to order from your table.</p>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Your name"
              value={tabNameInput}
              onChange={(e) => setTabNameInput(e.target.value)}
              className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                bg-[var(--pos-surface)] px-3 py-3 text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)]"
            />
            <button
              type="button"
              data-testid="guest-start-tab"
              disabled={starting || !tabNameInput.trim()}
              onClick={handleStartTab}
              className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-4 py-3 font-bold
                text-[var(--pos-accent-contrast)] disabled:opacity-40"
            >
              Start Tab
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 space-y-3 p-4">
        {taps.map((tap) => (
          <GuestTapCard key={tap.id} tap={tap} />
        ))}
        {items
          .filter((item) => item.category !== "DRAFT")
          .map((item) => (
            <GuestItemCard key={item.id} item={item} />
          ))}
      </div>

      <GuestOrderStatusList />
      <GuestPourModal />
      <GuestCheckoutModal />
    </div>
  );
}
