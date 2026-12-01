// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ItemVariant, PourSizeType, VenueFeatureFlags } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export class InvalidPourSizeInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPourSizeInputError";
  }
}

/** Crowler/growler/flight are fixed real container sizes — always this volume, regardless of what the tap's own full pour is sized at. Half/quarter scale off the full pour instead (see computeVolume). */
const FIXED_VOLUMES: Partial<Record<PourSizeType, number>> = {
  CROWLER: 32,
  GROWLER: 64,
  FLIGHT: 4,
};

/** Every non-full pour size is either a fraction of that tap's own full-pour volume (half/quarter) or a fixed real container size (crowler/growler/flight) — never a size the owner types in directly. */
export function computeVolume(type: PourSizeType, fullPourVolumeOz: number): number {
  if (type === "FULL_POUR") return fullPourVolumeOz;
  if (type === "HALF_POUR") return fullPourVolumeOz / 2;
  if (type === "QUARTER_POUR") return fullPourVolumeOz / 4;
  return FIXED_VOLUMES[type]!;
}

export interface PourSizeSetupInput {
  fullPour: { volumeOz: number; price: number };
  halfPourPrice?: number;
  quarterPourPrice?: number;
  crowlerPrice?: number;
  growlerPrice?: number;
  flightPrice?: number;
}

const OPTIONAL_TYPE_BY_INPUT_KEY: { key: keyof PourSizeSetupInput; type: PourSizeType }[] = [
  { key: "halfPourPrice", type: "HALF_POUR" },
  { key: "quarterPourPrice", type: "QUARTER_POUR" },
  { key: "crowlerPrice", type: "CROWLER" },
  { key: "growlerPrice", type: "GROWLER" },
  { key: "flightPrice", type: "FLIGHT" },
];

function validatePourSizeInput(input: PourSizeSetupInput): void {
  if (!(input.fullPour?.volumeOz > 0)) {
    throw new InvalidPourSizeInputError("Full pour volume must be a positive number.");
  }
  if (!(input.fullPour.price >= 0)) {
    throw new InvalidPourSizeInputError("Full pour price must be a non-negative number.");
  }
  for (const { key } of OPTIONAL_TYPE_BY_INPUT_KEY) {
    const value = input[key];
    if (value !== undefined && typeof value === "object") continue; // fullPour itself, unreachable here
    if (value !== undefined && !((value as number) >= 0)) {
      throw new InvalidPourSizeInputError(`${key} must be a non-negative number.`);
    }
  }
}

/**
 * The one place a tap's sellable pour sizes get created/updated/removed —
 * called when an owner sets up a new tap or changes a keg to a different
 * beer. Finds-or-creates the DRAFT Item for this beer (same (name,
 * category) lookup Toast import already uses), then upserts one
 * ItemVariant per size present in the input (keyed on the
 * (item, tap, pourSizeType) unique constraint) and deletes any optional
 * size's variant that's no longer present in the input (e.g. the owner
 * cleared a price that was previously set). Full pour is always present
 * and never deleted this way. Runs in one transaction.
 */
export async function setTapPourSizes(
  tapId: string,
  beerName: string,
  input: PourSizeSetupInput
): Promise<ItemVariant[]> {
  validatePourSizeInput(input);

  return prisma.$transaction(async (tx) => {
    let item = await tx.item.findFirst({ where: { name: beerName, category: "DRAFT" } });
    if (!item) {
      const { id: defaultTaxCategoryId } = await tx.taxCategory.findFirstOrThrow({ where: { isDefault: true } });
      item = await tx.item.create({ data: { name: beerName, category: "DRAFT", taxCategoryId: defaultTaxCategoryId } });
    }

    const upsertVariant = (type: PourSizeType, volumeOz: number, price: number) =>
      tx.itemVariant.upsert({
        where: { itemId_associatedTapId_pourSizeType: { itemId: item!.id, associatedTapId: tapId, pourSizeType: type } },
        update: { volumeOz, price, name: variantName(type, volumeOz) },
        create: {
          itemId: item!.id,
          associatedTapId: tapId,
          pourSizeType: type,
          volumeOz,
          price,
          name: variantName(type, volumeOz),
        },
      });

    const results: ItemVariant[] = [];
    results.push(await upsertVariant("FULL_POUR", input.fullPour.volumeOz, input.fullPour.price));

    for (const { key, type } of OPTIONAL_TYPE_BY_INPUT_KEY) {
      const price = input[key] as number | undefined;
      if (price === undefined) {
        await tx.itemVariant.deleteMany({ where: { itemId: item.id, associatedTapId: tapId, pourSizeType: type } });
        continue;
      }
      results.push(await upsertVariant(type, computeVolume(type, input.fullPour.volumeOz), price));
    }

    return results;
  });
}

function variantName(type: PourSizeType, volumeOz: number): string {
  const oz = Number.isInteger(volumeOz) ? volumeOz : volumeOz.toFixed(1);
  switch (type) {
    case "FULL_POUR":
      return `${oz}oz Pour`;
    case "HALF_POUR":
      return `${oz}oz Half Pour`;
    case "QUARTER_POUR":
      return `${oz}oz Quarter Pour`;
    case "FLIGHT":
      return `${oz}oz Flight`;
    case "CROWLER":
      return `${oz}oz Crowler`;
    case "GROWLER":
      return `${oz}oz Growler`;
  }
}

/** Full pour is never gated — every other size has its own venue-wide on/off switch. */
export function isPourSizeDisabled(type: PourSizeType | null, flags: VenueFeatureFlags): boolean {
  switch (type) {
    case "FLIGHT":
      return !flags.flightsEnabled;
    case "CROWLER":
      return !flags.crowlersEnabled;
    case "GROWLER":
      return !flags.growlersEnabled;
    case "HALF_POUR":
      return !flags.halfPoursEnabled;
    case "QUARTER_POUR":
      return !flags.quarterPoursEnabled;
    default:
      return false;
  }
}

interface VariantWithPourSize {
  pourSizeType: PourSizeType | null;
  [key: string]: unknown;
}
interface ItemWithVariants<V extends VariantWithPourSize> {
  variants: V[];
  [key: string]: unknown;
}

/**
 * The other half of the funnel-point pair alongside attachEffectivePricing
 * — called from the same two response-serialization sites (GET /api/items,
 * GET /api/guest/menu) so a disabled pour size is never offered anywhere,
 * with no per-component special-casing on the frontend.
 */
export function filterDisabledPourSizes<V extends VariantWithPourSize, T extends ItemWithVariants<V>>(
  items: T[],
  flags: VenueFeatureFlags
): T[] {
  return items.map((item) => ({
    ...item,
    variants: item.variants.filter((variant) => !isPourSizeDisabled(variant.pourSizeType, flags)),
  }));
}
