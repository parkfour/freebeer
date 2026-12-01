// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One queued "add these drinks to my tab" action, persisted while a
 * Wi-Fi drop keeps it from reaching taproom.local. `id` is generated
 * once, when the action is first queued, and reused verbatim on every
 * replay attempt of the SAME action — it's what the backend's
 * clientRequestId dedup check (guestOrderService.submitGuestOrderRequests)
 * keys on, so a replay after a lost response can't create a duplicate
 * order. `enqueuedAt` is what gives the queue its strict chronological
 * replay order.
 */
export interface QueuedOrderRequest {
  id: string;
  tabId: string;
  variantIds: string[];
  enqueuedAt: string;
}

export interface OfflineQueueStorage {
  getAll(): Promise<QueuedOrderRequest[]>;
  add(item: QueuedOrderRequest): Promise<void>;
  remove(id: string): Promise<void>;
}
