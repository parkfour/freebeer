// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later


import { TAX_CATEGORY_INCLUDE } from "../lib/pricing.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";

// Shared by the /api/tabs route modules.
/** 0 when the venue has bottle deposits disabled — computeDeposit still runs on every checkout path, just with a rate of 0. */
export async function getBottleDepositRate(): Promise<number> {
  const { bottleDepositEnabled, bottleDepositAmount } = await getVenueFeatureFlags();
  return bottleDepositEnabled ? Number(bottleDepositAmount) : 0;
}

export const tabInclude = {
  orderItems: {
    include: { variant: { include: { item: { include: { taxCategory: TAX_CATEGORY_INCLUDE } }, associatedTap: true } } },
    orderBy: { createdAt: "asc" as const },
  },
  // Needed by the bartender rail's Refund button, which lists a PAID tab's
  // captured transaction(s) to refund — a split-bill tab can have several.
  paymentTransactions: {
    orderBy: { createdAt: "asc" as const },
  },
};
