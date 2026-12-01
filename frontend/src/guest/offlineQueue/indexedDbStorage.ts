// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { OfflineQueueStorage, QueuedOrderRequest } from "./types";

const DB_NAME = "freebeer-guest-offline-queue";
const DB_VERSION = 1;
const STORE_NAME = "order-requests";

interface QueueDbSchema extends DBSchema {
  "order-requests": {
    key: string;
    value: QueuedOrderRequest;
  };
}

let dbPromise: Promise<IDBPDatabase<QueueDbSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<QueueDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<QueueDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      },
    });
  }
  return dbPromise;
}

/**
 * Real IndexedDB-backed queue storage — what actually survives a page
 * reload or the browser tab being closed while offline, unlike
 * InMemoryOfflineQueueStorage. Tested against fake-indexeddb (jsdom has
 * no IndexedDB) in indexedDbStorage.test.ts, including across a reload.
 */
export const indexedDbStorage: OfflineQueueStorage = {
  async getAll() {
    const db = await getDb();
    return db.getAll(STORE_NAME);
  },
  async add(item) {
    const db = await getDb();
    await db.put(STORE_NAME, item);
  },
  async remove(id) {
    const db = await getDb();
    await db.delete(STORE_NAME, id);
  },
};
