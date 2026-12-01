// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { prisma } from "../lib/prisma.js";
import {
  computeRemainingOzFromScale,
  computeVarianceOz,
  isDiscrepancyFlagged,
  type ScalePayload,
} from "../mqtt/scaleTelemetry.js";
import { emitTapVolumeChanged, emitTapVarianceFlagged } from "../sockets/io.js";

export class UnknownTapError extends Error {
  constructor(public tapNumber: number) {
    super(`No tap found with tap_number ${tapNumber}.`);
    this.name = "UnknownTapError";
  }
}

export class UncalibratedTapError extends Error {
  constructor(public tapNumber: number) {
    super(`Tap ${tapNumber} has no tare weight on file; cannot convert scale reading to volume.`);
    this.name = "UncalibratedTapError";
  }
}

export interface ScaleReadingResult {
  tapId: string;
  tapNumber: number;
  estimatedOz: number;
  actualOz: number;
  varianceOz: number;
  flagged: boolean;
}

/**
 * Applies one scale reading: converts gross weight to remaining ounces,
 * compares it against the POS's pour-tracked estimate (the value already
 * in Taps.remaining_oz, maintained by orderService as drinks are poured),
 * overwrites remaining_oz with the scale's measurement (source of truth
 * once a scale is present), and flags a >15oz disagreement for a line
 * flush/spillage check.
 */
export async function processScaleReading(payload: ScalePayload): Promise<ScaleReadingResult> {
  const tap = await prisma.tap.findUnique({ where: { tapNumber: payload.tapId } });
  if (!tap) throw new UnknownTapError(payload.tapId);
  if (tap.tareWeightLbs === null) throw new UncalibratedTapError(payload.tapId);

  const estimatedOz = tap.remainingOz;
  const actualOz = computeRemainingOzFromScale(
    payload.grossWeightLbs,
    tap.tareWeightLbs,
    tap.kegCapacityOz,
    tap.finalGravity,
    tap.temperatureC
  );
  const varianceOz = computeVarianceOz(estimatedOz, actualOz);
  const flagged = isDiscrepancyFlagged(varianceOz);

  const updatedTap = await prisma.tap.update({
    where: { id: tap.id },
    data: { remainingOz: actualOz },
  });

  // Keeps the Keg Scales screen's last reading current. Matches nothing
  // (no error) for a scale that hasn't announced itself yet.
  await prisma.scale.updateMany({
    where: payload.mac ? { macAddress: payload.mac.toUpperCase() } : { tapNumber: payload.tapId },
    data: {
      lastWeightLbs: payload.grossWeightLbs,
      lastSeenAt: new Date(),
      ...(payload.firmwareVersion ? { firmwareVersion: payload.firmwareVersion } : {}),
    },
  });

  emitTapVolumeChanged({ tapId: updatedTap.id, remainingOz: updatedTap.remainingOz });
  if (flagged) {
    emitTapVarianceFlagged({
      tapId: updatedTap.id,
      tapNumber: updatedTap.tapNumber,
      estimatedOz,
      actualOz,
      varianceOz,
    });
  }

  return {
    tapId: updatedTap.id,
    tapNumber: updatedTap.tapNumber,
    estimatedOz,
    actualOz,
    varianceOz,
    flagged,
  };
}
