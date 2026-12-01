// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GuestOrderRequest } from "../../types";
import { isNetworkError } from "./networkError";
import type { OfflineQueueStorage, QueuedOrderRequest } from "./types";

export type SubmitOrderRequestsFn = (
  tabId: string,
  variantIds: string[],
  clientRequestId?: string
) => Promise<GuestOrderRequest[]>;

export interface OfflineQueueServiceConfig {
  storage: OfflineQueueStorage;
  submitOrderRequests: SubmitOrderRequestsFn;
  onQueueChanged?: (queue: QueuedOrderRequest[]) => void;
  onReplaySuccess?: (item: QueuedOrderRequest, result: GuestOrderRequest[]) => void;
  onReplayFailure?: (item: QueuedOrderRequest, error: unknown) => void;
  now?: () => Date;
  generateId?: () => string;
}

function defaultGenerateId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Guest-portal offline order queue (Phase 4, Milestone 2): when
 * submitting an order fails with a genuine connectivity error (as
 * opposed to the server rejecting it), the action is persisted instead
 * of just failing, and gets replayed — in strict chronological order,
 * one at a time — once the connection to taproom.local comes back.
 *
 * Every queued item carries a stable `id` generated once, at enqueue
 * time, and reused on every replay attempt as `clientRequestId` — this
 * is what makes a replay-after-a-lost-response safe: the backend
 * (guestOrderService.submitGuestOrderRequests) recognizes the same key
 * and returns the already-created rows instead of ordering the drinks
 * twice.
 */
export class OfflineQueueService {
  private config: OfflineQueueServiceConfig;
  private replaying = false;

  constructor(config: OfflineQueueServiceConfig) {
    this.config = config;
  }

  /**
   * Updates the callback handlers on the existing instance, keeping
   * `storage`/`submitOrderRequests`/etc. as-is. The bootstrap singleton
   * (offlineQueue/index.ts) is constructed once per browser tab, before
   * any React component that would supply Zustand-action callbacks has
   * mounted — this is what lets the guest table page wire its own
   * `appendGuestOrderRequests` action into an already-built service on
   * mount, rather than needing a fresh instance (and a second IndexedDB
   * connection) per mount.
   */
  setHandlers(handlers: Pick<OfflineQueueServiceConfig, "onQueueChanged" | "onReplaySuccess" | "onReplayFailure">): void {
    this.config = { ...this.config, ...handlers };
  }

  /** The queue, oldest first — the order replay actually uses. */
  async getQueue(): Promise<QueuedOrderRequest[]> {
    const items = await this.config.storage.getAll();
    return [...items].sort((a, b) => a.enqueuedAt.localeCompare(b.enqueuedAt));
  }

  /**
   * Tries the live API call first. On a genuine network failure, queues
   * the action instead of throwing and returns null; on any other error
   * (a real rejection from the server), rethrows — queuing something
   * that can never succeed would just hide the problem from the guest.
   */
  async submitOrEnqueue(tabId: string, variantIds: string[]): Promise<GuestOrderRequest[] | null> {
    const id = this.config.generateId?.() ?? defaultGenerateId();
    try {
      return await this.config.submitOrderRequests(tabId, variantIds, id);
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      const item: QueuedOrderRequest = {
        id,
        tabId,
        variantIds,
        enqueuedAt: (this.config.now?.() ?? new Date()).toISOString(),
      };
      await this.config.storage.add(item);
      await this.notifyQueueChanged();
      return null;
    }
  }

  /**
   * Replays every queued action in strict chronological order, one at a
   * time (never concurrently — that's what would let replays land
   * out of order). A network failure on an item stops the run right
   * there, preserving the rest of the queue for the next attempt rather
   * than reordering around it. A genuine rejection (e.g. the tab closed
   * while offline) removes just that one item and reports it — retrying
   * it unchanged would never succeed, and it shouldn't block replay of
   * whatever comes after it.
   *
   * A no-op if a replay is already in flight, so a flapping connection
   * (rapid online/offline/online) can't start overlapping runs.
   */
  async replayQueue(): Promise<void> {
    if (this.replaying) return;
    this.replaying = true;
    try {
      const queue = await this.getQueue();
      for (const item of queue) {
        try {
          const result = await this.config.submitOrderRequests(item.tabId, item.variantIds, item.id);
          await this.config.storage.remove(item.id);
          this.config.onReplaySuccess?.(item, result);
          await this.notifyQueueChanged();
        } catch (err) {
          if (isNetworkError(err)) break; // still offline — stop, try again next time
          await this.config.storage.remove(item.id);
          this.config.onReplayFailure?.(item, err);
          await this.notifyQueueChanged();
        }
      }
    } finally {
      this.replaying = false;
    }
  }

  private async notifyQueueChanged(): Promise<void> {
    this.config.onQueueChanged?.(await this.getQueue());
  }
}
