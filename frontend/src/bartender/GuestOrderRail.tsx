// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { Bell, Check, X } from "lucide-react";
import { api } from "../lib/api";
import { getSocket, SOCKET_EVENTS } from "../lib/socket";
import { useStore } from "../store/useStore";
import type { GuestOrderRequest } from "../types";

export function GuestOrderRail() {
  const tabs = useStore((s) => s.tabs);
  const [pending, setPending] = useState<GuestOrderRequest[]>([]);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    api.getPendingOrderRequests().then(setPending).catch(() => {});
  }, []);

  useEffect(() => {
    const socket = getSocket();

    function onReceived(payload: { tabId: string; request: GuestOrderRequest }) {
      setPending((prev) => [...prev, payload.request]);
    }
    function onStatusChanged(payload: { requestId: string; status: string }) {
      if (payload.status !== "PENDING") {
        setPending((prev) => prev.filter((r) => r.id !== payload.requestId));
      }
    }

    socket.on(SOCKET_EVENTS.GUEST_ORDER_RECEIVED, onReceived);
    socket.on(SOCKET_EVENTS.GUEST_ORDER_STATUS_CHANGED, onStatusChanged);
    return () => {
      socket.off(SOCKET_EVENTS.GUEST_ORDER_RECEIVED, onReceived);
      socket.off(SOCKET_EVENTS.GUEST_ORDER_STATUS_CHANGED, onStatusChanged);
    };
  }, []);

  async function handleFulfill(id: string) {
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      await api.fulfillOrderRequest(id);
      setPending((prev) => prev.filter((r) => r.id !== id));
    } catch {
      // Left in the list — bartender can retry (e.g. keg ran dry between submit and approve).
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  async function handleReject(id: string) {
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      await api.rejectOrderRequest(id);
      setPending((prev) => prev.filter((r) => r.id !== id));
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  if (pending.length === 0) return null;

  return (
    <div
      data-testid="guest-order-rail"
      className="flex items-center gap-3 overflow-x-auto border-b border-amber-400/30 bg-amber-400/5 px-4 py-2"
    >
      <div className="flex items-center gap-1 text-xs font-bold text-[var(--pos-warning)]">
        <Bell size={14} className="animate-pulse" />
        GUEST ORDERS
      </div>
      {pending.map((request) => {
        const tab = tabs.find((t) => t.id === request.tabId);
        const busy = busyIds.has(request.id);
        const itemLabel = `${request.variant?.item?.name ?? "Item"} — ${request.variant?.name ?? ""}`;
        const tabLabel = tab?.tabName ?? request.tabId.slice(0, 8);
        return (
          <div
            key={request.id}
            data-testid={`guest-order-request-${request.id}`}
            className="flex shrink-0 items-stretch overflow-hidden rounded-lg border border-amber-400/40 bg-[var(--pos-surface)] text-sm"
          >
            {/* The whole card IS the fulfill button — that's the common
                case, working through the queue one drink at a time — with
                reject carved out as its own small, separated zone. Beats
                two same-size buttons sitting side by side doing opposite
                things, which is exactly the mis-tap risk on a tablet in a
                busy bar. */}
            <button
              type="button"
              aria-label={`Fulfill ${itemLabel}`}
              disabled={busy}
              onClick={() => handleFulfill(request.id)}
              className="flex flex-1 items-center gap-2 px-3 py-3 text-left hover:bg-emerald-500/10 active:bg-emerald-500/20 disabled:opacity-40"
            >
              <Check size={18} className="shrink-0 text-[var(--pos-success)]" />
              <div className="leading-tight">
                <div className="font-semibold text-[var(--pos-text)]">{itemLabel}</div>
                <div className="text-xs text-[var(--pos-text-muted)]">{tabLabel}</div>
              </div>
            </button>
            <button
              type="button"
              aria-label={`Reject ${itemLabel}`}
              disabled={busy}
              onClick={() => handleReject(request.id)}
              className="flex items-center justify-center border-l border-amber-400/20 bg-red-500/10 px-4 text-[var(--pos-danger)]
                hover:bg-red-500/20 active:bg-red-500/30 disabled:opacity-40"
            >
              <X size={18} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
