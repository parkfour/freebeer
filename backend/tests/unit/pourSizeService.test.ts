// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { computeVolume, isPourSizeDisabled, filterDisabledPourSizes } from "../../src/services/pourSizeService.js";
import { Prisma } from "@prisma/client";
import type { VenueFeatureFlags } from "@prisma/client";

function makeFlags(overrides: Partial<VenueFeatureFlags> = {}): VenueFeatureFlags {
  return {
    id: "global",
    tableServiceEnabled: true,
    floorPlanEnabled: false,
    atTableOrderingEnabled: true,
    kitchenEnabled: true,
    kitchenTicketMode: "TABLET",
    kitchenPrinterIp: null,
    flightsEnabled: true,
    crowlersEnabled: true,
    growlersEnabled: true,
    halfPoursEnabled: true,
    quarterPoursEnabled: true,
    tabOpenPolicy: "NAME_ONLY",
    tabOpenPreauthAmount: new Prisma.Decimal(50),
    kioskCheckoutEnabled: true,
    tipTierLowPercent: 18,
    tipTierMediumPercent: 20,
    tipTierHighPercent: 25,
    signatureRetentionDays: 90,
    bottleDepositEnabled: false,
    bottleDepositAmount: new Prisma.Decimal(0.1),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("computeVolume", () => {
  it("full pour is the given size unchanged", () => {
    expect(computeVolume("FULL_POUR", 20)).toBe(20);
  });

  it("half pour is always half of that tap's own full pour, whatever its size", () => {
    expect(computeVolume("HALF_POUR", 16)).toBe(8);
    expect(computeVolume("HALF_POUR", 20)).toBe(10);
    expect(computeVolume("HALF_POUR", 14)).toBe(7);
  });

  it("quarter pour is always a quarter of that tap's own full pour", () => {
    expect(computeVolume("QUARTER_POUR", 16)).toBe(4);
    expect(computeVolume("QUARTER_POUR", 20)).toBe(5);
  });

  it("crowler, growler, and flight are fixed real container sizes regardless of the full pour's size", () => {
    expect(computeVolume("CROWLER", 20)).toBe(32);
    expect(computeVolume("GROWLER", 14)).toBe(64);
    expect(computeVolume("FLIGHT", 16)).toBe(4);
  });
});

describe("isPourSizeDisabled", () => {
  it("full pour is never disabled, even if somehow flagged", () => {
    expect(isPourSizeDisabled("FULL_POUR", makeFlags())).toBe(false);
  });

  it("null pourSizeType (an untyped/legacy variant) is never disabled", () => {
    expect(isPourSizeDisabled(null, makeFlags({ flightsEnabled: false }))).toBe(false);
  });

  it("each other type follows its own flag", () => {
    expect(isPourSizeDisabled("FLIGHT", makeFlags({ flightsEnabled: false }))).toBe(true);
    expect(isPourSizeDisabled("CROWLER", makeFlags({ crowlersEnabled: false }))).toBe(true);
    expect(isPourSizeDisabled("GROWLER", makeFlags({ growlersEnabled: false }))).toBe(true);
    expect(isPourSizeDisabled("HALF_POUR", makeFlags({ halfPoursEnabled: false }))).toBe(true);
    expect(isPourSizeDisabled("QUARTER_POUR", makeFlags({ quarterPoursEnabled: false }))).toBe(true);
  });

  it("stays enabled when its flag is on", () => {
    expect(isPourSizeDisabled("HALF_POUR", makeFlags())).toBe(false);
  });
});

describe("filterDisabledPourSizes", () => {
  const items = [
    {
      id: "item-1",
      variants: [
        { id: "v-full", pourSizeType: "FULL_POUR" as const },
        { id: "v-half", pourSizeType: "HALF_POUR" as const },
        { id: "v-flight", pourSizeType: "FLIGHT" as const },
        { id: "v-merch", pourSizeType: null },
      ],
    },
  ];

  it("drops variants whose type is disabled, keeps the rest", () => {
    const result = filterDisabledPourSizes(items, makeFlags({ halfPoursEnabled: false }));
    const ids = result[0].variants.map((v) => v.id);
    expect(ids).toEqual(["v-full", "v-flight", "v-merch"]);
  });

  it("never drops full pour even when every other type is disabled", () => {
    const result = filterDisabledPourSizes(
      items,
      makeFlags({ flightsEnabled: false, crowlersEnabled: false, growlersEnabled: false, halfPoursEnabled: false, quarterPoursEnabled: false })
    );
    const ids = result[0].variants.map((v) => v.id);
    expect(ids).toEqual(["v-full", "v-merch"]);
  });

  it("keeps everything when all flags are enabled", () => {
    const result = filterDisabledPourSizes(items, makeFlags());
    expect(result[0].variants).toHaveLength(4);
  });
});
