// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import mqtt, { type MqttClient } from "mqtt";
import { startEmbeddedBroker, type EmbeddedBroker } from "../../src/mqtt/broker.js";
import { startScaleTelemetryListener, type ScaleTelemetryListener } from "../../src/mqtt/scaleListener.js";
import { OZ_PER_LB } from "../../src/mqtt/scaleTelemetry.js";
import type { ScaleReadingResult } from "../../src/services/scaleTelemetryService.js";

const prisma = new PrismaClient();
let tapNumberCounter = 93000 + Math.floor(Math.random() * 600000);

async function createFixtureTap(remainingOz = 1500) {
  const tapNumber = tapNumberCounter++;
  const tap = await prisma.tap.create({
    data: {
      tapNumber,
      beerName: "MQTT Test Beer",
      style: "Test",
      abv: 5,
      kegCapacityOz: 1984,
      remainingOz,
      tareWeightLbs: 30,
      active: true,
    },
  });
  return tap;
}

describe("MQTT scale telemetry: broker + listener wiring", () => {
  let broker: EmbeddedBroker;
  let listener: ScaleTelemetryListener;
  let publisher: MqttClient;
  let processedEvents: { result: ScaleReadingResult | null; error: Error | null }[] = [];

  beforeAll(async () => {
    broker = await startEmbeddedBroker(0); // ephemeral port
    listener = await startScaleTelemetryListener(`mqtt://localhost:${broker.port}`, {
      onProcessed: (result, error) => processedEvents.push({ result, error }),
    });
    publisher = mqtt.connect(`mqtt://localhost:${broker.port}`);
    await new Promise<void>((resolve) => publisher.on("connect", () => resolve()));
  });

  afterAll(async () => {
    publisher.end(true);
    await listener.stop();
    await broker.stop();
    await prisma.$disconnect();
  });

  function waitForProcessedCount(count: number, timeoutMs = 2000): Promise<void> {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const check = () => {
        if (processedEvents.length >= count) return resolve();
        if (Date.now() - start > timeoutMs) return reject(new Error("Timed out waiting for message processing"));
        setTimeout(check, 10);
      };
      check();
    });
  }

  it("processes a real MQTT-published scale reading end to end and updates the tap", async () => {
    const tap = await createFixtureTap(1500);
    processedEvents = [];

    const grossWeightLbs = 30 + 1200 / OZ_PER_LB;
    publisher.publish(
      `taproom/scales/tap/${tap.tapNumber}/weight`,
      JSON.stringify({ tap_id: tap.tapNumber, gross_weight_lbs: grossWeightLbs, timestamp: 1700000000 })
    );

    await waitForProcessedCount(1);

    expect(processedEvents[0].error).toBeNull();
    expect(processedEvents[0].result?.actualOz).toBeCloseTo(1200, 3);

    const updated = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(updated.remainingOz).toBeCloseTo(1200, 3);
  });

  it("matches the wildcard subscription for any tap number on the topic", async () => {
    const tapA = await createFixtureTap(500);
    const tapB = await createFixtureTap(500);
    processedEvents = [];

    publisher.publish(
      `taproom/scales/tap/${tapA.tapNumber}/weight`,
      JSON.stringify({ tap_id: tapA.tapNumber, gross_weight_lbs: 30 + 400 / OZ_PER_LB, timestamp: 1 })
    );
    publisher.publish(
      `taproom/scales/tap/${tapB.tapNumber}/weight`,
      JSON.stringify({ tap_id: tapB.tapNumber, gross_weight_lbs: 30 + 300 / OZ_PER_LB, timestamp: 1 })
    );

    await waitForProcessedCount(2);

    const tapNumbers = processedEvents.map((e) => e.result?.tapNumber).sort();
    expect(tapNumbers).toEqual([tapA.tapNumber, tapB.tapNumber].sort());
  });

  it("drops a malformed payload without crashing the listener, and keeps processing later messages", async () => {
    const tap = await createFixtureTap(1000);
    processedEvents = [];

    publisher.publish(`taproom/scales/tap/${tap.tapNumber}/weight`, "not valid json");
    await waitForProcessedCount(1);
    expect(processedEvents[0].error).not.toBeNull();
    expect(processedEvents[0].result).toBeNull();

    // The listener is still alive and processes a subsequent good message.
    publisher.publish(
      `taproom/scales/tap/${tap.tapNumber}/weight`,
      JSON.stringify({ tap_id: tap.tapNumber, gross_weight_lbs: 30 + 900 / OZ_PER_LB, timestamp: 1 })
    );
    await waitForProcessedCount(2);
    expect(processedEvents[1].error).toBeNull();
    expect(processedEvents[1].result?.actualOz).toBeCloseTo(900, 3);
  });

  it("logs and skips a reading for an unknown tap_id without throwing", async () => {
    processedEvents = [];
    publisher.publish(
      "taproom/scales/tap/999999/weight",
      JSON.stringify({ tap_id: 999999, gross_weight_lbs: 40, timestamp: 1 })
    );
    await waitForProcessedCount(1);
    expect(processedEvents[0].error?.name).toBe("UnknownTapError");
  });
});
