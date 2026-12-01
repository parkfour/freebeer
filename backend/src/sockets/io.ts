// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Server as IOServer, Socket } from "socket.io";
import { prisma } from "../lib/prisma.js";
import { isStaffNetworkIp } from "../lib/staffNetwork.js";

let ioInstance: IOServer | null = null;

export function setIO(io: IOServer) {
  ioInstance = io;
}

export function getIO(): IOServer | null {
  return ioInstance;
}

export const SOCKET_EVENTS = {
  ORDER_ITEM_ADDED: "order:item_added",
  TAP_VOLUME_CHANGED: "tap:volume_changed",
  TAB_STATUS_CHANGED: "tab:status_changed",
  // A guest opened a new tab from /table/:qrToken — TAB_STATUS_CHANGED
  // can't cover this, it only carries a status for a tab staff already
  // know about; this carries the full tab so the bartender rail can add
  // it without a refetch.
  TAB_CREATED: "tab:created",
  // Guest QR ordering (Phase 2): a guest submits a drink from /table/:tableId
  // and it should flash on the bartender rail instantly.
  GUEST_ORDER_RECEIVED: "guest_order_received",
  // Bartender marks a guest's pending request Fulfilled/Rejected; the
  // guest's phone reflects the new status in real time.
  GUEST_ORDER_STATUS_CHANGED: "guest_order_status_changed",
  // MQTT scale telemetry: a physical reading disagreed with the POS's
  // pour-tracked estimate for a tap by more than the discrepancy threshold.
  TAP_VARIANCE_FLAGGED: "tap:variance_flagged",
  // A manager changed the venue-wide theme/layout preset (POST
  // /api/admin/settings) — every connected terminal, handheld, and guest
  // QR view applies it live rather than only on next page load.
  SYSTEM_CONFIG_UPDATED: "system_config_updated",
  // Operating-mode toggles changed (POST /api/admin/feature-flags) —
  // every connected device, staff and guest alike, needs to react live
  // (e.g. a guest mid-order if at-table ordering just got turned off),
  // same reasoning as SYSTEM_CONFIG_UPDATED.
  FEATURE_FLAGS_UPDATED: "feature_flags_updated",
  // A FOOD order item was added anywhere (bartender, table-service,
  // fulfilled guest request) with kitchen routing on in TABLET/BOTH mode.
  KITCHEN_TICKET_RECEIVED: "kitchen_ticket_received",
  KITCHEN_TICKET_COMPLETED: "kitchen_ticket_completed",
  // A pricing rule was created/edited/deleted/toggled — every connected
  // device (including a guest already looking at the menu) needs to
  // re-fetch live, same reasoning as FEATURE_FLAGS_UPDATED.
  PRICING_RULES_UPDATED: "pricing_rules_updated",
  // A tap's pour sizes were set up/changed (PUT /api/taps/:id/pour-sizes)
  // or a pour-size type was toggled venue-wide — same reasoning as
  // PRICING_RULES_UPDATED, every device just re-fetches taps/items.
  POUR_SIZES_UPDATED: "pour_sizes_updated",
  // A table or seat was placed/moved/renamed/removed on the floor map
  // (Floor Plan Setup) — every connected staff device re-fetches
  // tables/seats live, same reasoning as POUR_SIZES_UPDATED. Staff-room
  // only: guests never see the floor map.
  FLOOR_PLAN_UPDATED: "floor_plan_updated",
  // A keg scale announced its boot or periodic heartbeat (MAC, IP, firmware version, status).
  SCALE_ANNOUNCED: "scale:announced",
  // Scales were created, updated, paired, or deleted.
  SCALES_UPDATED: "scales:updated",
} as const;

/** Room names — see attachConnectionHandlers for how a socket actually joins one. */
const STAFF_ROOM = "staff";
function tableRoom(tableNumber: number): string {
  return `table:${tableNumber}`;
}

/**
 * Every event tied to a specific tab goes to the staff room (the
 * bartender rail is one shared operational view across the whole venue —
 * it needs everything) plus that tab's table room, if it has one (a
 * walk-in/counter-service tab with no table has no guest device waiting
 * on it, so staff-only is correct there). Verified 2026-09-01 live: a
 * guest's own phone was already opening a socket connection with zero
 * scoping and receiving every other table's traffic over the wire before
 * this — this is what actually stops that, not just a future-proofing
 * exercise for public exposure.
 */
function emitToTabAudience(event: string, tableNumber: number | null | undefined, payload: unknown): void {
  const rooms = tableNumber ? [STAFF_ROOM, tableRoom(tableNumber)] : [STAFF_ROOM];
  ioInstance?.to(rooms).emit(event, payload);
}

export function emitOrderItemAdded(payload: { tabId: string; tableNumber?: number | null; orderItem: unknown }) {
  emitToTabAudience(SOCKET_EVENTS.ORDER_ITEM_ADDED, payload.tableNumber, payload);
}

/**
 * Deliberately NOT room-scoped: a tap serves potentially many tables
 * over its life (no Tap<->Table ownership in the data model), and a
 * guest can order from any tap on the menu, not just "their" table's —
 * every device, staff and guest alike, needs every tap's volume changes.
 * Nothing sensitive leaks through this one.
 */
export function emitTapVolumeChanged(payload: unknown) {
  ioInstance?.emit(SOCKET_EVENTS.TAP_VOLUME_CHANGED, payload);
}

export function emitTabStatusChanged(payload: { tabId: string; tableNumber?: number | null; status: string }) {
  emitToTabAudience(SOCKET_EVENTS.TAB_STATUS_CHANGED, payload.tableNumber, payload);
}

export function emitTabCreated(payload: { tab: unknown; tableNumber?: number | null }) {
  emitToTabAudience(SOCKET_EVENTS.TAB_CREATED, payload.tableNumber, payload);
}

export function emitGuestOrderReceived(payload: { tabId: string; tableNumber?: number | null; request: unknown }) {
  emitToTabAudience(SOCKET_EVENTS.GUEST_ORDER_RECEIVED, payload.tableNumber, payload);
}

export function emitGuestOrderStatusChanged(payload: { tabId: string; tableNumber?: number | null; [key: string]: unknown }) {
  emitToTabAudience(SOCKET_EVENTS.GUEST_ORDER_STATUS_CHANGED, payload.tableNumber, payload);
}

/** Deliberately NOT room-scoped — same reasoning as emitTapVolumeChanged (taps aren't table-owned). */
export function emitTapVarianceFlagged(payload: unknown) {
  ioInstance?.emit(SOCKET_EVENTS.TAP_VARIANCE_FLAGGED, payload);
}

/** Deliberately NOT room-scoped — venue-wide by design, for every terminal and every guest device alike. */
export function emitSystemConfigUpdated(payload: unknown) {
  ioInstance?.emit(SOCKET_EVENTS.SYSTEM_CONFIG_UPDATED, payload);
}

/** Deliberately NOT room-scoped, same reasoning as emitSystemConfigUpdated — a guest mid-order needs to know live if at-table ordering just got turned off. */
export function emitFeatureFlagsUpdated(payload: unknown) {
  ioInstance?.emit(SOCKET_EVENTS.FEATURE_FLAGS_UPDATED, payload);
}

/** Staff-room only — kitchen tickets are exactly the kind of "every staff device needs it" event the staff room already exists for (see emitToTabAudience's doc comment). */
export function emitKitchenTicketReceived(payload: unknown) {
  ioInstance?.to(STAFF_ROOM).emit(SOCKET_EVENTS.KITCHEN_TICKET_RECEIVED, payload);
}

export function emitKitchenTicketCompleted(payload: unknown) {
  ioInstance?.to(STAFF_ROOM).emit(SOCKET_EVENTS.KITCHEN_TICKET_COMPLETED, payload);
}

/** Deliberately NOT room-scoped, same reasoning as emitFeatureFlagsUpdated — a guest already looking at the menu needs to see a rule change live. No payload: every listener just re-fetches taps/items, simplest correct approach for something that changes rarely. */
export function emitPricingRulesUpdated(): void {
  ioInstance?.emit(SOCKET_EVENTS.PRICING_RULES_UPDATED, {});
}

/** Deliberately NOT room-scoped, same reasoning as emitPricingRulesUpdated. No payload: every listener just re-fetches taps/items. */
export function emitPourSizesUpdated(): void {
  ioInstance?.emit(SOCKET_EVENTS.POUR_SIZES_UPDATED, {});
}

/** Staff-room only, same reasoning as emitKitchenTicketReceived — the floor map is a staff-only surface. No payload: every listener just re-fetches tables/seats. */
export function emitFloorPlanUpdated(): void {
  ioInstance?.to(STAFF_ROOM).emit(SOCKET_EVENTS.FLOOR_PLAN_UPDATED, {});
}

/** Staff-room only — scale announcement carries device IP, MAC, firmware, and boot status. */
export function emitScaleAnnounced(payload: unknown): void {
  ioInstance?.to(STAFF_ROOM).emit(SOCKET_EVENTS.SCALE_ANNOUNCED, payload);
}

/** Staff-room only — scales list updated. */
export function emitScalesUpdated(payload?: unknown): void {
  ioInstance?.to(STAFF_ROOM).emit(SOCKET_EVENTS.SCALES_UPDATED, payload ?? {});
}

/**
 * Room joins can't be self-declared trust — a socket asking to join
 * "staff" or an arbitrary "table:N" has to be verified server-side, the
 * same way the equivalent HTTP routes already are, or the whole point of
 * room-scoping is defeated by anyone just asking for the room they want.
 *
 * "staff": gated by the same IP/CIDR check staffNetworkOnly.ts applies to
 * /api/admin/* (isStaffNetworkIp, lib/staffNetwork.ts) — one hop of
 * reverse proxy trusted, matching app.ts's `trust proxy` setting for
 * Express (Socket.io doesn't share that config, so this reads the
 * forwarded-for header directly).
 *
 * "table:<N>": resolved from a qrToken, never a client-supplied raw
 * table number — table numbers are small guessable integers, which is
 * exactly why qrToken exists for guest REST auth already (see the Guest
 * table QR tokens section in ARCHITECTURE.md); a room-join that trusted
 * a raw number would reopen that same hole over the socket transport.
 *
 * Both handlers fail closed and silently — an invalid attempt just never
 * joins anything, no error event, matching this codebase's posture on
 * the equivalent REST routes (an unknown qrToken 404s without leaking
 * whether the token format was merely wrong vs. never issued).
 */
function staffRequestIp(socket: Socket): string | undefined {
  const forwarded = socket.handshake.headers["x-forwarded-for"];
  const firstHop = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0]?.trim();
  return firstHop || socket.handshake.address;
}

export function attachConnectionHandlers(io: IOServer): void {
  io.on("connection", (socket) => {
    // The optional ack callback lets a caller (a real client, or a test)
    // know the join actually completed server-side before it does
    // anything that depends on being in the room — otherwise there's an
    // unavoidable race between "join event sent" and "join processed."
    socket.on("join:staff", (ack?: (joined: boolean) => void) => {
      const joined = isStaffNetworkIp(staffRequestIp(socket));
      if (joined) socket.join(STAFF_ROOM);
      ack?.(joined);
    });

    socket.on("join:table", async (payload: { qrToken?: unknown }, ack?: (joined: boolean) => void) => {
      const qrToken = payload?.qrToken;
      if (typeof qrToken !== "string" || !qrToken) {
        ack?.(false);
        return;
      }
      const table = await prisma.table.findUnique({ where: { qrToken } });
      if (table) socket.join(tableRoom(table.tableNumber));
      ack?.(Boolean(table));
    });

    socket.on("disconnect", () => {});
  });
}
