// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { OfflineQueueStorage, QueuedOrderRequest } from "./types";

/**
 * A plain in-memory OfflineQueueStorage — used by tests (jsdom has no
 * real IndexedDB implementation) and as the trivial "queueing isn't
 * available" fallback if IndexedDB itself is ever unreachable (private
 * browsing in some browsers, storage quota errors). Not persisted across
 * a page reload, unlike the real indexedDbStorage.ts.
 */
export class InMemoryOfflineQueueStorage implements OfflineQueueStorage {
  private items: QueuedOrderRequest[] = [];

  async getAll(): Promise<QueuedOrderRequest[]> {
    return [...this.items];
  }

  async add(item: QueuedOrderRequest): Promise<void> {
    this.items.push(item);
  }

  async remove(id: string): Promise<void> {
    this.items = this.items.filter((i) => i.id !== id);
  }
}
