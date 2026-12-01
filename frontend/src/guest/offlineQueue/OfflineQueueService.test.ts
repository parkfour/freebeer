// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi } from "vitest";
import { OfflineQueueService, type SubmitOrderRequestsFn } from "./OfflineQueueService";
import { InMemoryOfflineQueueStorage } from "./InMemoryOfflineQueueStorage";
import type { GuestOrderRequest } from "../../types";

function fakeRequest(id: string): GuestOrderRequest {
  return {
    id,
    tabId: "tab-1",
    variantId: "variant-1",
    status: "PENDING",
    orderItemId: null,
    createdAt: "2026-01-01T00:00:00.000Z", // fixed, not new Date() — two calls to this at different real-clock instants must still compare equal
    resolvedAt: null,
  };
}

let idCounter = 0;
function nextId(): string {
  return `id-${++idCounter}`;
}

describe("OfflineQueueService.submitOrEnqueue", () => {
  it("returns the live result and never touches the queue when the call succeeds", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async () => [fakeRequest("r-1")]);
    const service = new OfflineQueueService({ storage, submitOrderRequests, generateId: nextId });

    const result = await service.submitOrEnqueue("tab-1", ["v-1"]);

    expect(result).toEqual([fakeRequest("r-1")]);
    expect(await service.getQueue()).toEqual([]);
  });

  it("queues the action on a network failure instead of throwing, and returns null", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const service = new OfflineQueueService({
      storage,
      submitOrderRequests,
      generateId: nextId,
      now: () => new Date("2026-01-01T00:00:00.000Z"),
    });

    const result = await service.submitOrEnqueue("tab-1", ["v-1", "v-2"]);

    expect(result).toBeNull();
    const queue = await service.getQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ tabId: "tab-1", variantIds: ["v-1", "v-2"], enqueuedAt: "2026-01-01T00:00:00.000Z" });
  });

  it("rethrows a genuine rejection (not a network error) rather than queuing it", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async () => {
      throw new Error("Item variant xyz not found or inactive.");
    });
    const service = new OfflineQueueService({ storage, submitOrderRequests, generateId: nextId });

    await expect(service.submitOrEnqueue("tab-1", ["v-1"])).rejects.toThrow("not found or inactive");
    expect(await service.getQueue()).toEqual([]);
  });

  it("calls onQueueChanged when an item is enqueued", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const onQueueChanged = vi.fn();
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const service = new OfflineQueueService({ storage, submitOrderRequests, generateId: nextId, onQueueChanged });

    await service.submitOrEnqueue("tab-1", ["v-1"]);

    expect(onQueueChanged).toHaveBeenCalledOnce();
    expect(onQueueChanged.mock.calls[0][0]).toHaveLength(1);
  });
});

describe("OfflineQueueService.replayQueue", () => {
  it("replays queued items in strict chronological (enqueue) order", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const order: string[] = [];
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async (_tabId, variantIds) => {
      order.push(variantIds[0]);
      return [fakeRequest(variantIds[0])];
    });
    // Add out of chronological order to prove the queue sorts by enqueuedAt, not insertion order into storage.
    await storage.add({ id: "b", tabId: "tab-1", variantIds: ["second"], enqueuedAt: "2026-01-01T00:01:00.000Z" });
    await storage.add({ id: "a", tabId: "tab-1", variantIds: ["first"], enqueuedAt: "2026-01-01T00:00:00.000Z" });
    await storage.add({ id: "c", tabId: "tab-1", variantIds: ["third"], enqueuedAt: "2026-01-01T00:02:00.000Z" });

    const service = new OfflineQueueService({ storage, submitOrderRequests });
    await service.replayQueue();

    expect(order).toEqual(["first", "second", "third"]);
    expect(await service.getQueue()).toEqual([]);
  });

  it("reuses the item's own id as clientRequestId on replay — the dedup key stays stable across retries", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const seenClientRequestIds: (string | undefined)[] = [];
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async (_tab, _variants, clientRequestId) => {
      seenClientRequestIds.push(clientRequestId);
      return [fakeRequest("r-1")];
    });
    await storage.add({ id: "stable-id-1", tabId: "tab-1", variantIds: ["v-1"], enqueuedAt: "2026-01-01T00:00:00.000Z" });

    const service = new OfflineQueueService({ storage, submitOrderRequests });
    await service.replayQueue();

    expect(seenClientRequestIds).toEqual(["stable-id-1"]);
  });

  it("stops at the first item that still fails with a network error, preserving the rest of the queue", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const attempted: string[] = [];
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async (_tab, variantIds) => {
      attempted.push(variantIds[0]);
      if (variantIds[0] === "second") throw new TypeError("Failed to fetch");
      return [fakeRequest(variantIds[0])];
    });
    await storage.add({ id: "a", tabId: "tab-1", variantIds: ["first"], enqueuedAt: "2026-01-01T00:00:00.000Z" });
    await storage.add({ id: "b", tabId: "tab-1", variantIds: ["second"], enqueuedAt: "2026-01-01T00:01:00.000Z" });
    await storage.add({ id: "c", tabId: "tab-1", variantIds: ["third"], enqueuedAt: "2026-01-01T00:02:00.000Z" });

    const service = new OfflineQueueService({ storage, submitOrderRequests });
    await service.replayQueue();

    expect(attempted).toEqual(["first", "second"]); // never reaches "third" — still offline
    const remaining = await service.getQueue();
    expect(remaining.map((i) => i.id)).toEqual(["b", "c"]); // "first" was removed, the rest preserved in order
  });

  it("removes and reports (but does not block on) an item that fails with a genuine, non-network rejection", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const onReplayFailure = vi.fn();
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async (_tab, variantIds) => {
      if (variantIds[0] === "bad") throw new Error("Tab is not open for guest ordering.");
      return [fakeRequest(variantIds[0])];
    });
    await storage.add({ id: "a", tabId: "tab-1", variantIds: ["bad"], enqueuedAt: "2026-01-01T00:00:00.000Z" });
    await storage.add({ id: "b", tabId: "tab-1", variantIds: ["good"], enqueuedAt: "2026-01-01T00:01:00.000Z" });

    const service = new OfflineQueueService({ storage, submitOrderRequests, onReplayFailure });
    await service.replayQueue();

    expect(onReplayFailure).toHaveBeenCalledOnce();
    expect(onReplayFailure.mock.calls[0][0]).toMatchObject({ id: "a" });
    expect(await service.getQueue()).toEqual([]); // both resolved — "bad" dropped, "good" succeeded
  });

  it("is a no-op if a replay is already in flight (guards against overlapping runs from a flapping connection)", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    let concurrentCalls = 0;
    let maxConcurrent = 0;
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn(async (_tab, variantIds) => {
      concurrentCalls++;
      maxConcurrent = Math.max(maxConcurrent, concurrentCalls);
      await new Promise((r) => setTimeout(r, 10));
      concurrentCalls--;
      return [fakeRequest(variantIds[0])];
    });
    await storage.add({ id: "a", tabId: "tab-1", variantIds: ["v-1"], enqueuedAt: "2026-01-01T00:00:00.000Z" });

    const service = new OfflineQueueService({ storage, submitOrderRequests });
    await Promise.all([service.replayQueue(), service.replayQueue(), service.replayQueue()]);

    expect(maxConcurrent).toBe(1);
    expect(submitOrderRequests).toHaveBeenCalledOnce();
  });

  it("does nothing when the queue is empty", async () => {
    const storage = new InMemoryOfflineQueueStorage();
    const submitOrderRequests: SubmitOrderRequestsFn = vi.fn();
    const service = new OfflineQueueService({ storage, submitOrderRequests });

    await service.replayQueue();

    expect(submitOrderRequests).not.toHaveBeenCalled();
  });
});
