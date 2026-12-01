// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { OfflineQueueService } from "./OfflineQueueService";
import { indexedDbStorage } from "./indexedDbStorage";
import { guestApi } from "../../lib/guestApi";

export { OfflineQueueService } from "./OfflineQueueService";
export type { QueuedOrderRequest, OfflineQueueStorage } from "./types";
export { InMemoryOfflineQueueStorage } from "./InMemoryOfflineQueueStorage";

let service: OfflineQueueService | null = null;

/**
 * The tab-wide offline queue, backed by real IndexedDB. Callbacks
 * (onQueueChanged, onReplaySuccess, ...) aren't set here — a page
 * component wires those in on mount via `service.setHandlers(...)`, once
 * its own Zustand actions are available.
 */
export function getOfflineQueueService(): OfflineQueueService {
  if (!service) {
    service = new OfflineQueueService({
      storage: indexedDbStorage,
      submitOrderRequests: (tabId, variantIds, clientRequestId) =>
        guestApi.submitOrderRequests(tabId, variantIds, clientRequestId),
    });
  }
  return service;
}

/** Test hook: inject a specific instance (e.g. with in-memory storage and a fake submit function). */
export function setOfflineQueueService(s: OfflineQueueService): void {
  service = s;
}

/** Test hook: clear the cached singleton so the next getter rebuilds it. */
export function resetOfflineQueueService(): void {
  service = null;
}
