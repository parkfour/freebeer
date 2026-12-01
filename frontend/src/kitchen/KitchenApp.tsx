// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { CircleDot, UtensilsCrossed } from "lucide-react";
import { api } from "../lib/api";
import { getSocket, joinStaffRoom, SOCKET_EVENTS } from "../lib/socket";
import type { KitchenTicket } from "../types";

/**
 * Kitchen tablet — a single, focused kiosk screen (no category nav, no
 * table picker; it only ever shows FOOD tickets), structurally closer to
 * /table-service than to the three-pane bartender console. Each ticket
 * is one big tap target to mark done — the same "whole card is the
 * common action" pattern GuestOrderRail uses for fulfilling a guest
 * order, applied here since there's no secondary/destructive action to
 * carve out room for (no "reject a ticket" concept — a mistake is
 * handled as a void back at the register, not here).
 */
export default function KitchenApp() {
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [serverOnline, setServerOnline] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getKitchenTickets()
      .then(setTickets)
      .catch((err) => {
        if (err instanceof Error && /disabled/i.test(err.message)) setDisabled(true);
        else setError(err instanceof Error ? err.message : "Failed to load kitchen tickets.");
      });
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
    function onTicketReceived(ticket: KitchenTicket) {
      setTickets((prev) => [...prev, ticket]);
    }
    function onTicketCompleted(ticket: KitchenTicket) {
      setTickets((prev) => prev.filter((t) => t.id !== ticket.id));
    }

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on(SOCKET_EVENTS.KITCHEN_TICKET_RECEIVED, onTicketReceived);
    socket.on(SOCKET_EVENTS.KITCHEN_TICKET_COMPLETED, onTicketCompleted);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off(SOCKET_EVENTS.KITCHEN_TICKET_RECEIVED, onTicketReceived);
      socket.off(SOCKET_EVENTS.KITCHEN_TICKET_COMPLETED, onTicketCompleted);
    };
  }, []);

  async function handleComplete(ticketId: string) {
    setCompletingId(ticketId);
    setError(null);
    try {
      await api.completeKitchenTicket(ticketId);
      setTickets((prev) => prev.filter((t) => t.id !== ticketId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to complete that ticket.");
    } finally {
      setCompletingId(null);
    }
  }

  if (disabled) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-[var(--pos-bg)] p-6 text-center text-[var(--pos-text)]">
        <p className="text-lg font-bold">Kitchen routing is currently disabled.</p>
        <p className="mt-1 text-sm text-[var(--pos-text-muted)]">Ask a manager to turn it back on in Manager Settings.</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[var(--pos-bg)] text-[var(--pos-text)]">
      <header className="flex items-center gap-2 border-b border-[var(--pos-surface-border)] px-3 py-2">
        <CircleDot size={14} data-testid="server-status-dot" className={serverOnline ? "text-[var(--pos-success)]" : "text-[var(--pos-danger)]"} />
        <UtensilsCrossed size={16} />
        <span className="font-bold">Kitchen</span>
      </header>

      {error && (
        <p role="alert" className="px-3 pt-2 text-sm text-[var(--pos-danger)]">
          {error}
        </p>
      )}

      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
        {tickets.length === 0 && <p className="p-4 text-center text-sm text-[var(--pos-text-muted)]">No pending tickets.</p>}
        {tickets.map((ticket) => {
          const itemLabel = `${ticket.orderItem?.variant?.item?.name ?? "Item"} — ${ticket.orderItem?.variant?.name ?? ""}`;
          const tableLabel = ticket.tableNumber ? `Table ${ticket.tableNumber}` : ticket.tab?.tabName ?? "Counter";
          return (
            <button
              key={ticket.id}
              type="button"
              data-testid={`kitchen-ticket-${ticket.id}`}
              disabled={completingId === ticket.id}
              onClick={() => handleComplete(ticket.id)}
              className="flex w-full items-center justify-between rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
                bg-[var(--pos-surface)] p-4 text-left shadow-[var(--pos-shadow)] active:scale-[0.98] transition-transform
                disabled:opacity-40"
            >
              <div>
                <div className="text-lg font-[var(--pos-font-weight)]">{itemLabel}</div>
                <div className="text-sm text-[var(--pos-text-muted)]">{tableLabel}</div>
              </div>
              <div className="text-sm font-semibold text-[var(--pos-accent)]">
                {completingId === ticket.id ? "..." : "Mark Done"}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
