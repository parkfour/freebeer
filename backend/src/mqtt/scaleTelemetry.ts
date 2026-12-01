// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A US gallon of water weighs ~8.3454 lbs and holds 128 fl oz, so 1 lb of a
 * water-density liquid is about 128 / 8.3454 ≈ 15.34 fl oz. Used as default
 * fallback when specific gravity or temperature are not configured.
 */
export const OZ_PER_LB = 15.34;

/** Density of water at its 3.98 °C maximum, kg/L (Tanaka et al. 2001's a5 / 1000). */
export const WATER_DENSITY_4C_KG_L = 0.99997495;

/**
 * Water density in kg/L at temperatureC, from Tanaka et al. (2001),
 * Metrologia 38:301, the CIPM recommendation (valid 0–40 °C; clamped).
 */
export function waterDensityKgPerL(temperatureC: number): number {
  const t = Math.max(0, Math.min(40, temperatureC));
  const rel = 1 - ((t - 3.983035) ** 2 * (t + 301.797)) / (522528.9 * (t + 69.34881));
  return WATER_DENSITY_4C_KG_L * rel;
}

/**
 * Computes the fluid ounces per pound of beer given its Final Gravity (FG)
 * and draught temperature in Celsius.
 *
 * Physics:
 *   1 US gallon = 128 fluid ounces = 3.785411784 L
 *   Mass of 1 gal of water at 4°C = 8.345404 lbs
 *   Mass of 1 gal of beer = 8.345404 * FG * (rho_water(T) / rho_water(4°C)) lbs
 *   fl oz per lb = 128 / mass_of_1_gal_lbs
 *
 * If finalGravity or temperatureC are not provided, defaults to standard water (OZ_PER_LB = 15.34).
 */
export function computeFluidOzPerLb(
  finalGravity?: number | null,
  temperatureC?: number | null
): number {
  if (finalGravity === undefined || finalGravity === null || finalGravity <= 0) {
    return OZ_PER_LB;
  }
  const temp = (temperatureC !== undefined && temperatureC !== null) ? temperatureC : 3.0; // default 3°C cold cellar
  const rhoRel = waterDensityKgPerL(temp) / WATER_DENSITY_4C_KG_L;
  const lbsPerGallon = 8.345404 * finalGravity * rhoRel;
  return 128 / lbsPerGallon;
}

/** Taps whose POS-estimated vs. scale-measured remaining volume disagree by more than this are flagged for a line flush/spillage check. */
export const DISCREPANCY_THRESHOLD_OZ = 15;

export interface ScalePayload {
  tapId: number;
  grossWeightLbs: number;
  timestamp: number;
  mac?: string;
  firmwareVersion?: string;
}

export class InvalidScalePayloadError extends Error {
  constructor(reason: string) {
    super(`Invalid scale payload: ${reason}`);
    this.name = "InvalidScalePayloadError";
  }
}

/** Converts a scale's gross weight reading into remaining fluid ounces, clamped to a valid range for the keg. */
export function computeRemainingOzFromScale(
  grossWeightLbs: number,
  tareWeightLbs: number,
  kegCapacityOz: number,
  finalGravity?: number | null,
  temperatureC?: number | null
): number {
  const netLbs = Math.max(0, grossWeightLbs - tareWeightLbs);
  const ozPerLb = computeFluidOzPerLb(finalGravity, temperatureC);
  const oz = netLbs * ozPerLb;
  return Math.min(oz, kegCapacityOz);
}

/** Signed variance between the POS's pour-tracked estimate and the scale-measured actual volume. */
export function computeVarianceOz(estimatedOz: number, actualOz: number): number {
  return estimatedOz - actualOz;
}

export function isDiscrepancyFlagged(varianceOz: number): boolean {
  return Math.abs(varianceOz) > DISCREPANCY_THRESHOLD_OZ;
}

function parseRawJson(raw: string | Buffer | Record<string, unknown>): unknown {
  if (typeof raw === "string" || Buffer.isBuffer(raw)) {
    try {
      return JSON.parse(raw.toString("utf8"));
    } catch {
      throw new InvalidScalePayloadError("payload is not valid JSON");
    }
  }
  return raw;
}

/** Parses and validates a raw MQTT message body into a well-typed ScalePayload. Accepts a JSON string, a Buffer, or an already-parsed object. */
export function parseScalePayload(raw: string | Buffer | Record<string, unknown>): ScalePayload {
  const data = parseRawJson(raw) as Record<string, unknown>;

  if (typeof data !== "object" || data === null) {
    throw new InvalidScalePayloadError("payload must be a JSON object");
  }
  const { tap_id, gross_weight_lbs, timestamp } = data as Record<string, unknown>;

  if (typeof tap_id !== "number" || !Number.isFinite(tap_id)) {
    throw new InvalidScalePayloadError("tap_id must be a number");
  }
  if (typeof gross_weight_lbs !== "number" || !Number.isFinite(gross_weight_lbs)) {
    throw new InvalidScalePayloadError("gross_weight_lbs must be a number");
  }
  if (gross_weight_lbs < 0) {
    throw new InvalidScalePayloadError("gross_weight_lbs must not be negative");
  }
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) {
    throw new InvalidScalePayloadError("timestamp must be a number");
  }

  const mac = typeof data.mac === "string" ? data.mac : typeof data.mac_address === "string" ? data.mac_address : undefined;
  const firmwareVersion = typeof data.firmware_version === "string" ? data.firmware_version : typeof data.v === "string" ? data.v : undefined;

  return { tapId: tap_id, grossWeightLbs: gross_weight_lbs, timestamp, mac, firmwareVersion };
}
