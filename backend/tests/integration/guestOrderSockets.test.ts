// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { io as ioClient, type Socket } from "socket.io-client";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { buildServer } from "../../src/createServer.js";
import { SOCKET_EVENTS } from "../../src/sockets/io.js";
import { markTabPaid } from "../../src/services/paymentTransactionService.js";
import {
  submitGuestOrderRequests,
  fulfillGuestOrderRequest,
  rejectGuestOrderRequest,
} from "../../src/services/guestOrderService.js";

const prisma = new PrismaClient();
let tapNumberCounter = 91000 + Math.floor(Math.random() * 800000);
let tableNumberCounter = 91000 + Math.floor(Math.random() * 800000);

describe("Milestone: guest ordering Socket.io events", () => {
  let httpServer: ReturnType<typeof buildServer>["httpServer"];
  let app: ReturnType<typeof buildServer>["app"];
  let baseUrl: string;
  let clientSocket: Socket;

  beforeAll(async () => {
    const built = buildServer();
    httpServer = built.httpServer;
    app = built.app;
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
    // bartender rail (per this file's own test names), so it joins
    // "staff" and waits for the ack before any test submits/resolves a
    // guest order, avoiding a race between "join sent" and "join processed."
    await new Promise<void>((resolve) => clientSocket.emit("join:staff", () => resolve()));
  });

  afterEach(() => {
    clientSocket.disconnect();
  });

  async function makeFixture(remainingOz = 200) {
    const tapNumber = tapNumberCounter++;
    const tap = await prisma.tap.create({
      data: {
        tapNumber,
        beerName: "Guest Socket Test Beer",
        style: "Test",
        abv: 5,
        kegCapacityOz: 200,
        remainingOz,
        active: true,
      },
    });
    const item = await prisma.item.create({
      data: { name: "Guest Socket Test Beer", category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
    });
    const pint = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: tap.id },
    });
    const tab = await prisma.tab.create({ data: { tabName: "Guest Socket Tab", status: "OPEN", tableNumber: null } });
    return { tab, pint };
  }

  it("flashes guest_order_received on the bartender rail the instant a guest submits an order", async () => {
    const { tab, pint } = await makeFixture();

    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.GUEST_ORDER_RECEIVED, resolve);
    });

    await submitGuestOrderRequests(tab.id, [pint.id]);

    const payload = await eventPromise;
    expect(payload.tabId).toBe(tab.id);
    expect(payload.request.variantId).toBe(pint.id);
    expect(payload.request.status).toBe("PENDING");
  });

  it("emits guest_order_received once per submitted item when a guest orders multiple drinks", async () => {
    const { tab, pint } = await makeFixture();
    const received: any[] = [];
    clientSocket.on(SOCKET_EVENTS.GUEST_ORDER_RECEIVED, (payload) => received.push(payload));

    await submitGuestOrderRequests(tab.id, [pint.id, pint.id]);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(received).toHaveLength(2);
  });

  it("emits guest_order_status_changed with FULFILLED when the bartender approves a request", async () => {
    const { tab, pint } = await makeFixture();
    const [request] = await submitGuestOrderRequests(tab.id, [pint.id]);

    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.GUEST_ORDER_STATUS_CHANGED, resolve);
    });

    await fulfillGuestOrderRequest(request.id);

    const payload = await eventPromise;
    expect(payload.tabId).toBe(tab.id);
    expect(payload.requestId).toBe(request.id);
    expect(payload.status).toBe("FULFILLED");
    expect(payload.orderItem.variantId).toBe(pint.id);
  });

  it("emits tab:created on the bartender rail the instant a guest opens a new tab", async () => {
    const table = await prisma.table.create({
      data: { tableNumber: tableNumberCounter++, qrToken: randomUUID() },
    });

    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.TAB_CREATED, resolve);
    });

    const res = await request(app)
      .post(`/api/guest/tables/${table.qrToken}/tab`)
      .send({ tabName: "Socket Test Guest" })
      .expect(201);

    const payload = await eventPromise;
    expect(payload.tableNumber).toBe(table.tableNumber);
    expect(payload.tab.id).toBe(res.body.tab.id);
    expect(payload.tab.tabName).toBe("Socket Test Guest");
    expect(payload.tab.orderItems).toEqual([]);
  });

  it("emits tab:status_changed PAID exactly once when a tab is closed, not again on an idempotent replay", async () => {
    // markTabPaid is the one function every close path (guest checkout,
    // staff card/cash/split) routes through — a guest closing their own
    // tab used to emit nothing, leaving it OPEN on the bartender rail.
    const tab = await prisma.tab.create({
      data: { tabName: "Close Socket Tab", status: "OPEN", tableNumber: tableNumberCounter++ },
    });
    const received: any[] = [];
    clientSocket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, (payload) => received.push(payload));

    await markTabPaid(tab.id);
    await markTabPaid(tab.id);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ tabId: tab.id, tableNumber: tab.tableNumber, status: "PAID" });
  });

  it("emits guest_order_status_changed with REJECTED when the bartender declines a request", async () => {
    const { tab, pint } = await makeFixture();
    const [request] = await submitGuestOrderRequests(tab.id, [pint.id]);

    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.GUEST_ORDER_STATUS_CHANGED, resolve);
    });

    await rejectGuestOrderRequest(request.id, "86'd");

    const payload = await eventPromise;
    expect(payload.tabId).toBe(tab.id);
    expect(payload.requestId).toBe(request.id);
    expect(payload.status).toBe("REJECTED");
    expect(payload.reason).toBe("86'd");
  });
});
