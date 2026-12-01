// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  processScaleReading,
  UnknownTapError,
  UncalibratedTapError,
} from "../../src/services/scaleTelemetryService.js";
import { OZ_PER_LB } from "../../src/mqtt/scaleTelemetry.js";

const prisma = new PrismaClient();
let tapNumberCounter = 92000 + Math.floor(Math.random() * 700000);

async function createFixtureTap(overrides: { remainingOz?: number; tareWeightLbs?: number | null } = {}) {
  const tapNumber = tapNumberCounter++;
  return prisma.tap.create({
    data: {
      tapNumber,
      beerName: "Scale Test Beer",
      style: "Test",
      abv: 5,
      kegCapacityOz: 1984,
      remainingOz: overrides.remainingOz ?? 1500,
      tareWeightLbs: overrides.tareWeightLbs === undefined ? 30 : overrides.tareWeightLbs,
      active: true,
    },
  });
}

describe("processScaleReading", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("updates Taps.remaining_oz from the scale's gross weight minus tare weight", async () => {
    const tap = await createFixtureTap({ remainingOz: 1500 });
    // 30lb tare + 1000oz worth of liquid.
    const grossWeightLbs = 30 + 1000 / OZ_PER_LB;

    const result = await processScaleReading({
      tapId: tap.tapNumber,
      grossWeightLbs,
      timestamp: 1700000000,
    });

    expect(result.actualOz).toBeCloseTo(1000, 3);
    expect(result.estimatedOz).toBe(1500);
    expect(result.varianceOz).toBeCloseTo(500, 3);
    expect(result.flagged).toBe(true);

    const updated = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(updated.remainingOz).toBeCloseTo(1000, 3);
  });

  it("does not flag when the scale roughly agrees with the POS estimate", async () => {
    const tap = await createFixtureTap({ remainingOz: 1000 });
    const grossWeightLbs = 30 + 995 / OZ_PER_LB; // within 15oz of 1000

    const result = await processScaleReading({ tapId: tap.tapNumber, grossWeightLbs, timestamp: 1 });

    expect(result.flagged).toBe(false);
    expect(Math.abs(result.varianceOz)).toBeLessThanOrEqual(15);
  });

  it("clamps the computed volume to the keg's capacity", async () => {
    const tap = await createFixtureTap({ remainingOz: 1984 });
    const grossWeightLbs = 30 + 3000 / OZ_PER_LB; // would imply more than a full keg

    const result = await processScaleReading({ tapId: tap.tapNumber, grossWeightLbs, timestamp: 1 });

    expect(result.actualOz).toBe(1984);
  });

  it("throws UnknownTapError for a tap_id with no matching tap_number", async () => {
    await expect(
      processScaleReading({ tapId: 999999, grossWeightLbs: 40, timestamp: 1 })
    ).rejects.toThrow(UnknownTapError);
  });

  it("throws UncalibratedTapError when the tap has no tare weight on file", async () => {
    const tap = await createFixtureTap({ tareWeightLbs: null });
    await expect(
      processScaleReading({ tapId: tap.tapNumber, grossWeightLbs: 40, timestamp: 1 })
    ).rejects.toThrow(UncalibratedTapError);

    // The reading was rejected, not silently applied.
    const unchanged = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    expect(unchanged.remainingOz).toBe(1500);
  });
});
