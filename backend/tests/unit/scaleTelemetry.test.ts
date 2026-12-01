// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import {
  OZ_PER_LB,
  DISCREPANCY_THRESHOLD_OZ,
  computeRemainingOzFromScale,
  computeVarianceOz,
  isDiscrepancyFlagged,
  parseScalePayload,
  InvalidScalePayloadError,
  waterDensityKgPerL,
} from "../../src/mqtt/scaleTelemetry.js";

describe("waterDensityKgPerL", () => {
  // Reference values from Tanaka et al. (2001), Table 4 (air-free water, kg/m³ / 1000).
  it.each([
    [0, 0.99984283],
    [4, 0.99997495],
    [10, 0.99970268],
    [20, 0.9982067],
    [25, 0.99704703],
  ])("is %s °C -> %s kg/L", (t, expected) => {
    expect(waterDensityKgPerL(t)).toBeCloseTo(expected, 6);
  });
});

describe("computeRemainingOzFromScale", () => {
  it("converts gross weight minus tare weight into fluid ounces", () => {
    // 30 lbs full-ish liquid over a 30 lb empty keg -> straightforward oz math.
    const result = computeRemainingOzFromScale(60, 30, 1984);
    expect(result).toBeCloseTo(30 * OZ_PER_LB, 5);
  });

  it("clamps to 0 when the scale reads at or below the tare weight (empty keg)", () => {
    expect(computeRemainingOzFromScale(30, 30, 1984)).toBe(0);
    expect(computeRemainingOzFromScale(28, 30, 1984)).toBe(0); // scale noise below tare
  });

  it("clamps to keg capacity when the computed volume would exceed it", () => {
    // A miscalibrated/incorrect tare could otherwise imply more than a full keg.
    const result = computeRemainingOzFromScale(1000, 0, 1984);
    expect(result).toBe(1984);
  });

  it("returns a full keg's worth of ounces for a freshly tapped keg", () => {
    const fullGrossWeight = 30 + 1984 / OZ_PER_LB;
    expect(computeRemainingOzFromScale(fullGrossWeight, 30, 1984)).toBeCloseTo(1984, 5);
  });

  it("adjusts volume calculation based on Final Gravity (FG) and Temperature", () => {
    // 100 lbs of liquid net
    // Default water fallback (OZ_PER_LB = 15.34): 100 * 15.34 = 1534 oz
    const defaultOz = computeRemainingOzFromScale(130, 30, 2000);
    expect(defaultOz).toBeCloseTo(1534, 1);

    // Heavy stout (FG = 1.025) at 2°C (35.6°F) -> denser liquid, fewer fl oz per pound
    const heavyStoutOz = computeRemainingOzFromScale(130, 30, 2000, 1.025, 2.0);
    // At FG = 1.025 and 2°C, 100 lbs gives ~1496.4 fl oz (nearly 38 fl oz less than water estimate!)
    expect(heavyStoutOz).toBeLessThan(defaultOz);
    expect(heavyStoutOz).toBeCloseTo(1496.4, 0);

    // Light lager (FG = 1.008) at 4°C
    const lightLagerOz = computeRemainingOzFromScale(130, 30, 2000, 1.008, 4.0);
    expect(lightLagerOz).toBeCloseTo(1521.6, 0);
  });
});

describe("computeVarianceOz / isDiscrepancyFlagged", () => {
  it("computes signed variance as estimated minus actual", () => {
    expect(computeVarianceOz(100, 80)).toBe(20);
    expect(computeVarianceOz(80, 100)).toBe(-20);
    expect(computeVarianceOz(100, 100)).toBe(0);
  });

  it("flags a discrepancy strictly greater than 15oz in either direction", () => {
    expect(isDiscrepancyFlagged(16)).toBe(true);
    expect(isDiscrepancyFlagged(-16)).toBe(true);
    expect(isDiscrepancyFlagged(15)).toBe(false);
    expect(isDiscrepancyFlagged(-15)).toBe(false);
    expect(isDiscrepancyFlagged(0)).toBe(false);
  });

  it("exposes the 15oz threshold as a named constant", () => {
    expect(DISCREPANCY_THRESHOLD_OZ).toBe(15);
  });
});

describe("parseScalePayload", () => {
  it("parses a well-formed JSON payload matching the spec shape", () => {
    const raw = JSON.stringify({ tap_id: 3, gross_weight_lbs: 42.5, timestamp: 1700000000 });
    const parsed = parseScalePayload(raw);
    expect(parsed).toEqual({ tapId: 3, grossWeightLbs: 42.5, timestamp: 1700000000 });
  });

  it("also accepts an already-parsed object (not just a JSON string)", () => {
    const parsed = parseScalePayload({ tap_id: 7, gross_weight_lbs: 10, timestamp: 1700000001 });
    expect(parsed).toEqual({ tapId: 7, grossWeightLbs: 10, timestamp: 1700000001 });
  });

  it("also accepts a raw Buffer, as delivered by the mqtt client", () => {
    const buf = Buffer.from(JSON.stringify({ tap_id: 1, gross_weight_lbs: 5, timestamp: 1700000002 }));
    const parsed = parseScalePayload(buf);
    expect(parsed).toEqual({ tapId: 1, grossWeightLbs: 5, timestamp: 1700000002 });
  });

  it("rejects malformed JSON", () => {
    expect(() => parseScalePayload("{not json")).toThrow(InvalidScalePayloadError);
  });

  it("rejects a payload missing required fields", () => {
    expect(() => parseScalePayload(JSON.stringify({ tap_id: 3 }))).toThrow(InvalidScalePayloadError);
    expect(() => parseScalePayload(JSON.stringify({ gross_weight_lbs: 5 }))).toThrow(InvalidScalePayloadError);
  });

  it("rejects non-numeric field types", () => {
    expect(() =>
      parseScalePayload(JSON.stringify({ tap_id: "3", gross_weight_lbs: 5, timestamp: 1 }))
    ).toThrow(InvalidScalePayloadError);
    expect(() =>
      parseScalePayload(JSON.stringify({ tap_id: 3, gross_weight_lbs: "heavy", timestamp: 1 }))
    ).toThrow(InvalidScalePayloadError);
  });

  it("rejects a negative gross weight", () => {
    expect(() =>
      parseScalePayload(JSON.stringify({ tap_id: 3, gross_weight_lbs: -5, timestamp: 1 }))
    ).toThrow(InvalidScalePayloadError);
  });
});
