// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes } from "node:crypto";
import type { VenueFeatureFlags } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

/** A table's guest-QR token — opaque, unlike its guessable tableNumber (see the Table model). */
export function generateQrToken(): string {
  return randomBytes(24).toString("base64url");
}

export const KITCHEN_TICKET_MODES = ["TABLET", "PRINTER", "BOTH"] as const;
export type KitchenTicketMode = (typeof KITCHEN_TICKET_MODES)[number];

export const TAB_OPEN_POLICIES = ["NAME_ONLY", "CARD_FOR_ID", "CARD_PREAUTH"] as const;
export type TabOpenPolicy = (typeof TAB_OPEN_POLICIES)[number];

export class InvalidFeatureFlagsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidFeatureFlagsError";
  }
}

// Same fixed-id singleton pattern as systemSettingsService.ts.
const FLAGS_ID = "global";

/** The venue's current operating-mode flags, lazily creating the all-enabled default row on first read. */
export async function getVenueFeatureFlags(): Promise<VenueFeatureFlags> {
  return prisma.venueFeatureFlags.upsert({
    where: { id: FLAGS_ID },
    update: {},
    create: { id: FLAGS_ID },
  });
}

export interface UpdateVenueFeatureFlagsInput {
  tableServiceEnabled?: boolean;
  /** Floor map (tabs at bar seats/tables) vs just tabs — see the schema's doc comment. */
  floorPlanEnabled?: boolean;
  atTableOrderingEnabled?: boolean;
  kitchenEnabled?: boolean;
  kitchenTicketMode?: string;
  /** Empty string clears it back to unset (null), same as every other optional text field in this codebase. */
  kitchenPrinterIp?: string;
  /** Every pour size except the full pour — see pourSizeService.ts. */
  flightsEnabled?: boolean;
  crowlersEnabled?: boolean;
  growlersEnabled?: boolean;
  halfPoursEnabled?: boolean;
  quarterPoursEnabled?: boolean;
  /** How a new tab gets opened venue-wide — see the Tab model doc comment / ARCHITECTURE.md. */
  tabOpenPolicy?: string;
  /** Only meaningful when tabOpenPolicy is CARD_PREAUTH. */
  tabOpenPreauthAmount?: number;
  /** Customer-facing touch checkout kiosk — card tender only. */
  kioskCheckoutEnabled?: boolean;
  /** Percentages (1-100), not dollar amounts. */
  tipTierLowPercent?: number;
  tipTierMediumPercent?: number;
  tipTierHighPercent?: number;
  /** Days a captured Signature row is kept before SignatureRetentionService purges it. */
  signatureRetentionDays?: number;
  /** State-mandated per-CAN_BOTTLE-item deposit — see the schema's doc comment on why this defaults off. */
  bottleDepositEnabled?: boolean;
  /** Dollar amount, only meaningful when bottleDepositEnabled is true. */
  bottleDepositAmount?: number;
}

function isValidPercent(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 100;
}

export async function updateVenueFeatureFlags(input: UpdateVenueFeatureFlagsInput): Promise<VenueFeatureFlags> {
  if (input.kitchenTicketMode !== undefined && !KITCHEN_TICKET_MODES.includes(input.kitchenTicketMode as KitchenTicketMode)) {
    throw new InvalidFeatureFlagsError(
      `Unknown kitchenTicketMode "${input.kitchenTicketMode}". Valid values: ${KITCHEN_TICKET_MODES.join(", ")}.`
    );
  }
  if (input.tabOpenPolicy !== undefined && !TAB_OPEN_POLICIES.includes(input.tabOpenPolicy as TabOpenPolicy)) {
    throw new InvalidFeatureFlagsError(
      `Unknown tabOpenPolicy "${input.tabOpenPolicy}". Valid values: ${TAB_OPEN_POLICIES.join(", ")}.`
    );
  }
  if (input.tabOpenPreauthAmount !== undefined && !(input.tabOpenPreauthAmount > 0)) {
    throw new InvalidFeatureFlagsError("tabOpenPreauthAmount must be a positive number.");
  }
  for (const [key, value] of [
    ["tipTierLowPercent", input.tipTierLowPercent],
    ["tipTierMediumPercent", input.tipTierMediumPercent],
    ["tipTierHighPercent", input.tipTierHighPercent],
  ] as const) {
    if (value !== undefined && !isValidPercent(value)) {
      throw new InvalidFeatureFlagsError(`${key} must be a whole number between 1 and 100.`);
    }
  }
  if (input.signatureRetentionDays !== undefined && !(Number.isInteger(input.signatureRetentionDays) && input.signatureRetentionDays > 0)) {
    throw new InvalidFeatureFlagsError("signatureRetentionDays must be a positive whole number.");
  }
  if (input.bottleDepositAmount !== undefined && !(input.bottleDepositAmount > 0)) {
    throw new InvalidFeatureFlagsError("bottleDepositAmount must be a positive number.");
  }

  await getVenueFeatureFlags(); // ensures the singleton row exists before this plain update
  return prisma.venueFeatureFlags.update({
    where: { id: FLAGS_ID },
    data: {
      tableServiceEnabled: input.tableServiceEnabled,
      floorPlanEnabled: input.floorPlanEnabled,
      atTableOrderingEnabled: input.atTableOrderingEnabled,
      kitchenEnabled: input.kitchenEnabled,
      kitchenTicketMode: input.kitchenTicketMode,
      kitchenPrinterIp: input.kitchenPrinterIp === "" ? null : input.kitchenPrinterIp,
      flightsEnabled: input.flightsEnabled,
      crowlersEnabled: input.crowlersEnabled,
      growlersEnabled: input.growlersEnabled,
      halfPoursEnabled: input.halfPoursEnabled,
      quarterPoursEnabled: input.quarterPoursEnabled,
      tabOpenPolicy: input.tabOpenPolicy,
      tabOpenPreauthAmount: input.tabOpenPreauthAmount,
      kioskCheckoutEnabled: input.kioskCheckoutEnabled,
      tipTierLowPercent: input.tipTierLowPercent,
      tipTierMediumPercent: input.tipTierMediumPercent,
      tipTierHighPercent: input.tipTierHighPercent,
      signatureRetentionDays: input.signatureRetentionDays,
      bottleDepositEnabled: input.bottleDepositEnabled,
      bottleDepositAmount: input.bottleDepositAmount,
    },
  });
}

// Same layout as the public demo (scripts/demo-floor-plan.sql): the bar
// along the top row, two rows of two tables below it.
const STARTER_SEATS = [1, 2, 3, 4].map((seatNumber) => ({ seatNumber, posRow: 0, posCol: seatNumber - 1 }));
const STARTER_TABLES = [
  { tableNumber: 1, posRow: 2, posCol: 0 },
  { tableNumber: 2, posRow: 2, posCol: 2 },
  { tableNumber: 3, posRow: 4, posCol: 0 },
  { tableNumber: 4, posRow: 4, posCol: 2 },
];

/**
 * Puts 4 bar seats and 4 tables on the floor map when it's switched on
 * with nothing placed yet, so a venue that picks "tabs at tables" can
 * open one straight away and rearrange later in Floor Plan Setup.
 * Tables that already exist unplaced (e.g. made by printing QR codes)
 * keep their QR token. Returns whether it placed anything.
 */
export async function placeStarterFloorPlan(): Promise<boolean> {
  const [placedSeats, placedTables] = await Promise.all([
    prisma.seat.count({ where: { posRow: { not: null } } }),
    prisma.table.count({ where: { posRow: { not: null } } }),
  ]);
  if (placedSeats + placedTables > 0) return false;
  await prisma.$transaction([
    ...STARTER_SEATS.map(({ seatNumber, posRow, posCol }) =>
      prisma.seat.upsert({ where: { seatNumber }, update: { posRow, posCol }, create: { seatNumber, posRow, posCol } })
    ),
    ...STARTER_TABLES.map(({ tableNumber, posRow, posCol }) =>
      prisma.table.upsert({
        where: { tableNumber },
        update: { posRow, posCol },
        create: { tableNumber, posRow, posCol, qrToken: generateQrToken() },
      })
    ),
  ]);
  return true;
}
