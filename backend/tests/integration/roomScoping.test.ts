// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { io as ioClient, type Socket } from "socket.io-client";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { buildServer } from "../../src/createServer.js";
import { SOCKET_EVENTS, emitTabStatusChanged } from "../../src/sockets/io.js";

const prisma = new PrismaClient();

/**
 * Proves the actual isolation Part 1 exists for — not just that join
 * events are handled, but that a socket genuinely only receives what its
 * room membership allows. Confirmed live earlier (2026-09-01) that a
 * guest's own phone was receiving every other table's traffic before
 * this; these are the tests that would have caught it.
 */
describe("Socket.io room scoping", () => {
  let httpServer: ReturnType<typeof buildServer>["httpServer"];
  let baseUrl: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    const built = buildServer();
    httpServer = built.httpServer;
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const port = (httpServer.address() as AddressInfo).port;
    baseUrl = `http://localhost:${port}`;
  });

  afterAll(async () => {
    // Without this, every run left its tables behind and the random numbers
    // below collided more often with each run (unique table_number).
    await prisma.table.deleteMany({ where: { id: { in: createdTableIds } } });
    await prisma.$disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  afterEach(() => {
    for (const s of sockets.splice(0)) s.disconnect();
  });

  function connect(): Promise<Socket> {
    return new Promise((resolve) => {
      const s = ioClient(baseUrl, { transports: ["websocket"], forceNew: true });
      s.on("connect", () => {
        sockets.push(s);
        resolve(s);
      });
    });
  }

  function joinStaff(s: Socket): Promise<boolean> {
    return new Promise((resolve) => s.emit("join:staff", resolve));
  }

  function joinTable(s: Socket, qrToken: string): Promise<boolean> {
    return new Promise((resolve) => s.emit("join:table", { qrToken }, resolve));
  }

  const createdTableIds: string[] = [];
  async function makeTable(tableNumber: number) {
    const table = await prisma.table.create({ data: { tableNumber, qrToken: randomUUID() } });
    createdTableIds.push(table.id);
    return table;
  }

  it("a table-room socket receives an event scoped to its own table but not a different table's", async () => {
    const tableA = await makeTable(20001 + Math.floor(Math.random() * 1000));
    const tableB = await makeTable(30001 + Math.floor(Math.random() * 1000));

    const socketA = await connect();
    expect(await joinTable(socketA, tableA.qrToken)).toBe(true);

    const receivedByA: unknown[] = [];
    socketA.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, (p) => receivedByA.push(p));

    emitTabStatusChanged({ tabId: "tab-b", tableNumber: tableB.tableNumber, status: "PAID" });
    emitTabStatusChanged({ tabId: "tab-a", tableNumber: tableA.tableNumber, status: "PAID" });

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(receivedByA).toHaveLength(1);
    expect((receivedByA[0] as { tabId: string }).tabId).toBe("tab-a");
  });

  it("a table-room socket does not receive a staff-only (no table) event", async () => {
    const table = await makeTable(40001 + Math.floor(Math.random() * 1000));
    const socket = await connect();
    expect(await joinTable(socket, table.qrToken)).toBe(true);

    const received: unknown[] = [];
    socket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, (p) => received.push(p));

    emitTabStatusChanged({ tabId: "walk-in-tab", tableNumber: null, status: "PAID" }); // no table -> staff only

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(received).toHaveLength(0);
  });

  it("a socket that never joined anything receives no tab-scoped events at all", async () => {
    const table = await makeTable(50001 + Math.floor(Math.random() * 1000));
    const socket = await connect(); // deliberately no join:staff or join:table

    const received: unknown[] = [];
    socket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, (p) => received.push(p));

    emitTabStatusChanged({ tabId: "tab-x", tableNumber: table.tableNumber, status: "PAID" });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(received).toHaveLength(0);
  });

  it("staff receives every table's events, not just one", async () => {
    const tableA = await makeTable(60001 + Math.floor(Math.random() * 1000));
    const tableB = await makeTable(70001 + Math.floor(Math.random() * 1000));

    const staffSocket = await connect();
    expect(await joinStaff(staffSocket)).toBe(true);

    const received: unknown[] = [];
    staffSocket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, (p) => received.push(p));

    emitTabStatusChanged({ tabId: "tab-a", tableNumber: tableA.tableNumber, status: "PAID" });
    emitTabStatusChanged({ tabId: "tab-b", tableNumber: tableB.tableNumber, status: "PAID" });
    emitTabStatusChanged({ tabId: "tab-walkin", tableNumber: null, status: "PAID" });

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(received).toHaveLength(3);
  });

  it("join:staff fails (ack false, no room joined) when the connecting address isn't on the staff network", async () => {
    const original = process.env.ADMIN_ALLOWED_CIDRS;
    process.env.ADMIN_ALLOWED_CIDRS = "203.0.113.0/24"; // excludes the loopback this test connects from
    try {
      const socket = await connect();
      const joined = await joinStaff(socket);
      expect(joined).toBe(false);

      const received: unknown[] = [];
      socket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, (p) => received.push(p));
      emitTabStatusChanged({ tabId: "tab-secret", tableNumber: null, status: "PAID" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(received).toHaveLength(0);
    } finally {
      if (original === undefined) delete process.env.ADMIN_ALLOWED_CIDRS;
      else process.env.ADMIN_ALLOWED_CIDRS = original;
    }
  });

  it("join:table fails (ack false, no room joined) for an unknown qrToken", async () => {
    const socket = await connect();
    expect(await joinTable(socket, "not-a-real-token")).toBe(false);
  });

  it("join:table resolves to the correct table, not just any table", async () => {
    const tableA = await makeTable(80001 + Math.floor(Math.random() * 1000));
    const tableB = await makeTable(85001 + Math.floor(Math.random() * 1000));

    const socket = await connect();
    expect(await joinTable(socket, tableA.qrToken)).toBe(true);

    const received: unknown[] = [];
    socket.on(SOCKET_EVENTS.TAB_STATUS_CHANGED, (p) => received.push(p));

    emitTabStatusChanged({ tabId: "tab-b-only", tableNumber: tableB.tableNumber, status: "PAID" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(received).toHaveLength(0); // proves it joined table A's room specifically, not table B's
  });
});
