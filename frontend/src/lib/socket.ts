// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { io, type Socket } from "socket.io-client";

export const SOCKET_EVENTS = {
  ORDER_ITEM_ADDED: "order:item_added",
  TAP_VOLUME_CHANGED: "tap:volume_changed",
  TAB_STATUS_CHANGED: "tab:status_changed",
  TAB_CREATED: "tab:created",
  GUEST_ORDER_RECEIVED: "guest_order_received",
  GUEST_ORDER_STATUS_CHANGED: "guest_order_status_changed",
  TAP_VARIANCE_FLAGGED: "tap:variance_flagged",
  SYSTEM_CONFIG_UPDATED: "system_config_updated",
  FEATURE_FLAGS_UPDATED: "feature_flags_updated",
  KITCHEN_TICKET_RECEIVED: "kitchen_ticket_received",
  KITCHEN_TICKET_COMPLETED: "kitchen_ticket_completed",
  PRICING_RULES_UPDATED: "pricing_rules_updated",
  POUR_SIZES_UPDATED: "pour_sizes_updated",
  FLOOR_PLAN_UPDATED: "floor_plan_updated",
  SCALE_ANNOUNCED: "scale:announced",
  SCALES_UPDATED: "scales:updated",
} as const;

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io({ autoConnect: true, transports: ["websocket", "polling"] });
  }
  return socket;
}

/**
 * Room joins (backend/src/sockets/io.ts) — call once per `connect` event,
 * not just once at mount, since Socket.io rooms don't survive a
 * reconnect. joinStaffRoom() is for the bartender rail (needs every
 * table's events); joinTableRoom() is for a guest's own device (only
 * ever its own table's).
 */
export function joinStaffRoom(): void {
  getSocket().emit("join:staff");
}

export function joinTableRoom(qrToken: string): void {
  getSocket().emit("join:table", { qrToken });
}
