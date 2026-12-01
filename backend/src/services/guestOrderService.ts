// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { GuestOrderRequestStatus, TabStatus } from "../lib/prismaEnums.js";
import { prisma } from "../lib/prisma.js";
import { addOrderItemsToTab } from "./orderService.js";
import { emitGuestOrderReceived, emitGuestOrderStatusChanged } from "../sockets/io.js";

export class TabNotFoundError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} not found.`);
    this.name = "TabNotFoundError";
  }
}

export class TabNotOpenForGuestOrdersError extends Error {
  constructor(public tabId: string) {
    super(`Tab ${tabId} is not open for guest ordering.`);
    this.name = "TabNotOpenForGuestOrdersError";
  }
}

export class GuestVariantNotFoundError extends Error {
  constructor(public variantId: string) {
    super(`Item variant ${variantId} not found or inactive.`);
    this.name = "GuestVariantNotFoundError";
  }
}

export class GuestOrderRequestNotFoundError extends Error {
  constructor(public requestId: string) {
    super(`Guest order request ${requestId} not found.`);
    this.name = "GuestOrderRequestNotFoundError";
  }
}

export class GuestOrderRequestNotPendingError extends Error {
  constructor(public requestId: string, public status: GuestOrderRequestStatus) {
    super(`Guest order request ${requestId} is already ${status}, not PENDING.`);
    this.name = "GuestOrderRequestNotPendingError";
  }
}

const guestOrderRequestInclude = {
  variant: { include: { item: true, associatedTap: true } },
} as const;

/**
 * A guest submits one or more drinks from the mobile menu; each becomes a
 * PENDING request awaiting bartender approval.
 *
 * `clientRequestId` (set by the guest client's offline queue — Phase 4,
 * Milestone 2) makes a retried submission idempotent: if the *exact*
 * batch already landed (the server processed it, but the client never
 * saw the response — a Wi-Fi drop between the two — and later replayed
 * the same queued action), the existing rows are returned instead of
 * creating duplicates. This is a good-faith, not airtight-under-true-
 * concurrency check (a plain query-then-create, not a serializable
 * transaction) — proportionate to what's actually being protected
 * against here (a guest's phone retrying a queued action it can only
 * ever replay one at a time, not a financial double-charge), unlike the
 * payment engine's equivalent, which needs the stronger guarantee.
 */
export async function submitGuestOrderRequests(tabId: string, variantIds: string[], clientRequestId?: string) {
  if (variantIds.length === 0) {
    throw new Error("At least one variantId is required.");
  }

  if (clientRequestId) {
    const existing = await prisma.guestOrderRequest.findMany({
      where: { tabId, clientRequestId },
      include: guestOrderRequestInclude,
      orderBy: { createdAt: "asc" },
    });
    if (existing.length > 0) return existing; // idempotent replay — this batch already happened
  }

  const tab = await prisma.tab.findUnique({ where: { id: tabId } });
  if (!tab) throw new TabNotFoundError(tabId);
  if (tab.status !== TabStatus.OPEN) throw new TabNotOpenForGuestOrdersError(tabId);

  const requests = [];
  for (const variantId of variantIds) {
    const variant = await prisma.itemVariant.findUnique({
      where: { id: variantId },
      include: { item: true },
    });
    if (!variant || !variant.item.active) {
      throw new GuestVariantNotFoundError(variantId);
    }

    const request = await prisma.guestOrderRequest.create({
      data: { tabId, variantId, status: GuestOrderRequestStatus.PENDING, clientRequestId },
      include: guestOrderRequestInclude,
    });
    requests.push(request);
  }

  for (const request of requests) {
    emitGuestOrderReceived({ tabId, tableNumber: tab.tableNumber, request });
  }

  return requests;
}

async function loadPendingRequest(requestId: string) {
  // Includes the tab (not just tabId) so callers can room-scope their
  // emit to the guest's table without a second query — tableNumber lives
  // on Tab, not GuestOrderRequest.
  const request = await prisma.guestOrderRequest.findUnique({ where: { id: requestId }, include: { tab: true } });
  if (!request) throw new GuestOrderRequestNotFoundError(requestId);
  if (request.status !== GuestOrderRequestStatus.PENDING) {
    throw new GuestOrderRequestNotPendingError(requestId, request.status);
  }
  return request;
}

/**
 * Bartender approves a pending guest request: creates the real OrderItem
 * through the same atomic tap-volume-deducting path staff orders use, then
 * marks the request FULFILLED and links it to that OrderItem.
 */
export async function fulfillGuestOrderRequest(requestId: string) {
  const request = await loadPendingRequest(requestId);

  const [orderItem] = await addOrderItemsToTab(request.tabId, [request.variantId]);

  const updated = await prisma.guestOrderRequest.update({
    where: { id: requestId },
    data: { status: GuestOrderRequestStatus.FULFILLED, orderItemId: orderItem.id, resolvedAt: new Date() },
    include: guestOrderRequestInclude,
  });

  emitGuestOrderStatusChanged({
    tabId: request.tabId,
    tableNumber: request.tab.tableNumber,
    requestId,
    status: GuestOrderRequestStatus.FULFILLED,
    orderItem,
  });

  return updated;
}

/** Bartender declines a pending guest request; the tab and tap volume are untouched. */
export async function rejectGuestOrderRequest(requestId: string, reason?: string) {
  const request = await loadPendingRequest(requestId);

  const updated = await prisma.guestOrderRequest.update({
    where: { id: requestId },
    data: { status: GuestOrderRequestStatus.REJECTED, resolvedAt: new Date() },
    include: guestOrderRequestInclude,
  });

  emitGuestOrderStatusChanged({
    tabId: request.tabId,
    tableNumber: request.tab.tableNumber,
    requestId,
    status: GuestOrderRequestStatus.REJECTED,
    reason,
  });

  return updated;
}

/** For the bartender rail: every request awaiting a Fulfill/Reject decision. */
export async function listPendingGuestOrderRequests() {
  return prisma.guestOrderRequest.findMany({
    where: { status: GuestOrderRequestStatus.PENDING },
    include: { ...guestOrderRequestInclude, tab: true },
    orderBy: { createdAt: "asc" },
  });
}
