// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { io as ioClient, type Socket } from "socket.io-client";
import type { AddressInfo } from "node:net";
import { buildServer } from "../../src/createServer.js";
import { SOCKET_EVENTS } from "../../src/sockets/io.js";

const prisma = new PrismaClient();
// Randomized, not the fixed 9201/9202 this file used to hardcode — a
// second run against a persistent test DB (no cleanup in this file)
// would otherwise collide on tap_number's unique constraint.
function uniqueTapNumber() {
  return 90000 + Math.floor(Math.random() * 9000);
}

describe("Milestone 2: Socket.io real-time events", () => {
  let httpServer: ReturnType<typeof buildServer>["httpServer"];
  let baseUrl: string;
  let clientSocket: Socket;

  beforeAll(async () => {
    const built = buildServer();
    httpServer = built.httpServer;
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const port = (httpServer.address() as AddressInfo).port;
    baseUrl = `http://localhost:${port}`;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  beforeEach(async () => {
    clientSocket = ioClient(baseUrl, { transports: ["websocket"], forceNew: true });
    await new Promise<void>((resolve) => clientSocket.on("connect", () => resolve()));
    // Room-scoped now (see sockets/io.ts) — this client stands in for the
    // bartender rail, which needs everything, so it joins "staff" and
    // waits for the ack before any test emits an event, avoiding a race
    // between "join sent" and "join processed" server-side.
    await new Promise<void>((resolve) => clientSocket.emit("join:staff", () => resolve()));
  });

  afterEach(() => {
    clientSocket.disconnect();
  });

  it("connects successfully", () => {
    expect(clientSocket.connected).toBe(true);
  });

  it("emits order:item_added when a variant is added to a tab", async () => {
    const tap = await prisma.tap.create({
      data: {
        tapNumber: uniqueTapNumber(),
        beerName: "Socket Test Keg",
        style: "Test",
        abv: 5,
        kegCapacityOz: 500,
        remainingOz: 500,
      },
    });
    const item = await prisma.item.create({ data: { name: "Socket Test Keg", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true } });
    const pint = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
    });
    const tab = await prisma.tab.create({ data: { tabName: "Socket Tab", status: "OPEN" } });

    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.ORDER_ITEM_ADDED, resolve);
    });

    const { addOrderItemsToTab } = await import("../../src/services/orderService.js");
    await addOrderItemsToTab(tab.id, [pint.id]);

    const payload = await eventPromise;
    expect(payload.tabId).toBe(tab.id);
    expect(payload.orderItem.variantId).toBe(pint.id);
  });

  it("emits tap:volume_changed when keg volume changes", async () => {
    const tap = await prisma.tap.create({
      data: {
        tapNumber: uniqueTapNumber(),
        beerName: "Volume Event Keg",
        style: "Test",
        abv: 5,
        kegCapacityOz: 500,
        remainingOz: 500,
      },
    });

    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.TAP_VOLUME_CHANGED, resolve);
    });

    const { emitTapVolumeChanged } = await import("../../src/sockets/io.js");
    emitTapVolumeChanged({ tapId: tap.id, remainingOz: 450 });

    const payload = await eventPromise;
    expect(payload).toEqual({ tapId: tap.id, remainingOz: 450 });
  });

  it("emits tab:status_changed when a tab moves from OPEN to PAID", async () => {
    const tab = await prisma.tab.create({ data: { tabName: "Status Event Tab", status: "OPEN" } });

    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, resolve);
    });

    const { emitTabStatusChanged } = await import("../../src/sockets/io.js");
    emitTabStatusChanged({ tabId: tab.id, status: "PAID" });

    const payload = await eventPromise;
    expect(payload).toEqual({ tabId: tab.id, status: "PAID" });
  });
});
