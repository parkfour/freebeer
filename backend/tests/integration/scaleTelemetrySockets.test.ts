// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { io as ioClient, type Socket } from "socket.io-client";
import type { AddressInfo } from "node:net";
import { buildServer } from "../../src/createServer.js";
import { SOCKET_EVENTS } from "../../src/sockets/io.js";
import { processScaleReading } from "../../src/services/scaleTelemetryService.js";
import { OZ_PER_LB } from "../../src/mqtt/scaleTelemetry.js";

const prisma = new PrismaClient();
let tapNumberCounter = 94000 + Math.floor(Math.random() * 500000);

async function createFixtureTap(remainingOz = 1500) {
  const tapNumber = tapNumberCounter++;
  return prisma.tap.create({
    data: {
      tapNumber,
      beerName: "Socket Scale Test Beer",
      style: "Test",
      abv: 5,
      kegCapacityOz: 1984,
      remainingOz,
      tareWeightLbs: 30,
      active: true,
    },
  });
}

describe("Milestone: scale telemetry Socket.io events", () => {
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
  });

  afterEach(() => {
    clientSocket.disconnect();
  });

  it("emits tap:volume_changed whenever a scale reading is processed", async () => {
    const tap = await createFixtureTap(1500);
    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.TAP_VOLUME_CHANGED, resolve);
    });

    await processScaleReading({
      tapId: tap.tapNumber,
      grossWeightLbs: 30 + 1490 / OZ_PER_LB, // small, unflagged variance
      timestamp: 1,
    });

    const payload = await eventPromise;
    expect(payload.tapId).toBe(tap.id);
    expect(payload.remainingOz).toBeCloseTo(1490, 3);
  });

  it("emits tap:variance_flagged only when the discrepancy exceeds 15oz", async () => {
    const tap = await createFixtureTap(1500);
    const eventPromise = new Promise<any>((resolve) => {
      clientSocket.on(SOCKET_EVENTS.TAP_VARIANCE_FLAGGED, resolve);
    });

    await processScaleReading({
      tapId: tap.tapNumber,
      grossWeightLbs: 30 + 1000 / OZ_PER_LB, // 500oz off from the POS estimate
      timestamp: 1,
    });

    const payload = await eventPromise;
    expect(payload.tapId).toBe(tap.id);
    expect(payload.tapNumber).toBe(tap.tapNumber);
    expect(payload.estimatedOz).toBe(1500);
    expect(payload.actualOz).toBeCloseTo(1000, 3);
    expect(Math.abs(payload.varianceOz)).toBeGreaterThan(15);
  });

  it("does not emit tap:variance_flagged when the reading is within tolerance", async () => {
    const tap = await createFixtureTap(1000);
    let flagged = false;
    clientSocket.on(SOCKET_EVENTS.TAP_VARIANCE_FLAGGED, () => {
      flagged = true;
    });

    await processScaleReading({
      tapId: tap.tapNumber,
      grossWeightLbs: 30 + 998 / OZ_PER_LB,
      timestamp: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(flagged).toBe(false);
  });
});
