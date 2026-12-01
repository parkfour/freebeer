// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import "fake-indexeddb/auto";
import { describe, it, expect, vi } from "vitest";
import type { QueuedOrderRequest } from "./types";

// jsdom has no IndexedDB; fake-indexeddb is a spec-complete in-memory one,
// so this exercises the real persistence code a guest's offline orders
// depend on to survive a page reload.
function queued(id: string, variantIds = ["v-1"]): QueuedOrderRequest {
  return { id, tabId: "tab-1", variantIds, enqueuedAt: new Date(0).toISOString() };
}

async function freshStorage() {
  vi.resetModules(); // a new module instance = a page reload's fresh DB connection
  return (await import("./indexedDbStorage")).indexedDbStorage;
}

describe("indexedDbStorage", () => {
  it("stores, lists and removes queued orders", async () => {
    const storage = await freshStorage();
    await storage.add(queued("a"));
    await storage.add(queued("b", ["v-2", "v-3"]));

    expect((await storage.getAll()).map((q) => q.id).sort()).toEqual(["a", "b"]);

    await storage.remove("a");
    expect(await storage.getAll()).toEqual([queued("b", ["v-2", "v-3"])]);
    await storage.remove("b");
  });

  it("keeps queued orders across a reload", async () => {
    await (await freshStorage()).add(queued("survivor"));

    const afterReload = await freshStorage();

    expect(await afterReload.getAll()).toEqual([queued("survivor")]);
    await afterReload.remove("survivor");
  });

  it("re-adding the same id replaces it rather than duplicating (a retried enqueue)", async () => {
    const storage = await freshStorage();
    await storage.add(queued("dup", ["v-1"]));
    await storage.add(queued("dup", ["v-9"]));

    expect(await storage.getAll()).toEqual([queued("dup", ["v-9"])]);
    await storage.remove("dup");
  });
});
