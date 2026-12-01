// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { io as ioClient } from "socket.io-client";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import { buildServer } from "../../src/createServer.js";
import { prisma } from "../../src/lib/prisma.js";

const app = createApp();
const GUEST_IP = "203.0.113.7";

// Staff devices don't log in for routine sales, so the network gate is the
// only thing between a guest phone and these routes. A guest IP once could
// open, list, and mark any tab PAID here with no payment at all.
const STAFF_ROUTES: Array<["get" | "post" | "patch", string]> = [
  ["get", "/api/tabs"],
  ["post", "/api/tabs"],
  ["get", "/api/tabs/any-id"],
  ["post", "/api/tabs/any-id/order-items"],
  ["post", "/api/tabs/any-id/cash-checkout"],
  ["post", "/api/tabs/any-id/split-checkout"],
  ["get", "/api/taps"],
  ["get", "/api/items"],
  ["patch", "/api/items/any-id"],
  ["get", "/api/order-requests"],
  ["patch", "/api/order-requests/any-id/fulfill"],
];

describe("staff-only routes from a guest-network IP", () => {
  it.each(STAFF_ROUTES)("%s %s is refused", async (method, path) => {
    await request(app)[method](path).set("X-Forwarded-For", GUEST_IP).send({}).expect(403);
  });

  it("the settle-without-payment route no longer exists", async () => {
    await request(app).patch("/api/tabs/any-id/pay").expect(404);
  });
});

describe("Tab.cardToken", () => {
  const created: string[] = [];
  afterAll(async () => {
    await prisma.tab.deleteMany({ where: { id: { in: created } } });
  });

  it("is never returned by staff or guest tab payloads", async () => {
    const res = await request(app).post("/api/tabs").send({ tabName: "Token Leak Check", cardToken: "tok_do_not_leak", tableNumber: 950000 + Math.floor(Math.random() * 40000) }).expect(201);
    created.push(res.body.id);

    const payloads = [
      res.body,
      (await request(app).get("/api/tabs").expect(200)).body,
      (await request(app).get(`/api/tabs/${res.body.id}`).expect(200)).body,
      (await request(app).get(`/api/guest/tabs/${res.body.id}`).expect(200)).body,
    ];
    for (const body of payloads) expect(JSON.stringify(body)).not.toContain("tok_do_not_leak");
  });
});

// Staff are trusted by network, not login, so a foreign web page opened on
// a staff tablet must not be able to borrow that tablet's trust.
describe("cross-origin requests", () => {
  it("refuses a write whose Origin is another site", async () => {
    await request(app).post("/api/tabs").set("Origin", "https://evil.example").send({ tabName: "x" }).expect(403);
  });

  it("allows a write from the app's own origin", async () => {
    const res = await request(app).post("/api/tabs").set("Host", "taproom.local").set("Origin", "http://taproom.local").send({ tabName: "Same Origin Check" }).expect(201);
    await prisma.tab.delete({ where: { id: res.body.id } });
  });

  it("allows cross-origin reads (nothing to forge) but sends no CORS headers", async () => {
    const res = await request(app).get("/api/version").set("Origin", "https://evil.example").expect(200);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  describe("Socket.io handshake", () => {
    let httpServer: ReturnType<typeof buildServer>["httpServer"];
    let baseUrl: string;

    beforeAll(async () => {
      httpServer = buildServer().httpServer;
      await new Promise<void>((resolve) => httpServer.listen(0, resolve));
      baseUrl = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
    });
    afterAll(async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });

    function connects(origin: string): Promise<boolean> {
      return new Promise((resolve) => {
        const s = ioClient(baseUrl, { transports: ["websocket"], forceNew: true, reconnection: false, extraHeaders: { Origin: origin } });
        s.on("connect", () => { s.disconnect(); resolve(true); });
        s.on("connect_error", () => { s.disconnect(); resolve(false); });
      });
    }

    it("rejects a handshake from another site", async () => {
      expect(await connects("https://evil.example")).toBe(false);
    });

    it("accepts a handshake from the app's own origin", async () => {
      expect(await connects(baseUrl)).toBe(true);
    });
  });
});

// The guest API is for guest (table) tabs only. A staff-opened bar tab,
// possibly with a card on file, must look nonexistent from a phone.
describe("guest API tab scoping", () => {
  it("answers 404 for a bar tab on every guest tab route", async () => {
    const barTab = await prisma.tab.create({ data: { tabName: "Bar Tab Scope Check" } });
    try {
      await request(app).get(`/api/guest/tabs/${barTab.id}`).expect(404);
      await request(app).post(`/api/guest/tabs/${barTab.id}/order-requests`).send({ variantIds: ["x"] }).expect(404);
      await request(app).post(`/api/guest/tabs/${barTab.id}/checkout/start`).send({ tipPercent: 0 }).expect(404);
      await request(app).post(`/api/guest/tabs/${barTab.id}/checkout/finalize`).send({}).expect(404);
    } finally {
      await prisma.tab.delete({ where: { id: barTab.id } });
    }
  });

  it("still serves a table tab", async () => {
    const tableTab = await prisma.tab.create({ data: { tabName: "Table Tab Scope Check", tableNumber: 950000 + Math.floor(Math.random() * 40000) } });
    try {
      await request(app).get(`/api/guest/tabs/${tableTab.id}`).expect(200);
    } finally {
      await prisma.tab.delete({ where: { id: tableTab.id } });
    }
  });
});
