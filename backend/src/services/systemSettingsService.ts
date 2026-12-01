// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SystemSettings } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export const THEME_PRESETS = ["toast-dark", "square-light", "clover-tactile"] as const;
export type ThemePreset = (typeof THEME_PRESETS)[number];

export const LAYOUT_PRESETS = ["toast", "square"] as const;
export type LayoutPreset = (typeof LAYOUT_PRESETS)[number];

export class InvalidSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSettingsError";
  }
}

// Fixed, well-known id: this table only ever has one row, for the whole
// venue. Using a literal id (rather than "find the first row, or create
// one if none exists") avoids a race between two concurrent first-reads
// both trying to create the singleton row.
const SETTINGS_ID = "global";
const DEFAULTS = { themePreset: THEME_PRESETS[0] as string, layoutPreset: LAYOUT_PRESETS[0] as string };

/** The venue's current UI settings, lazily creating the default row on first read. */
export async function getSystemSettings(): Promise<SystemSettings> {
  return prisma.systemSettings.upsert({
    where: { id: SETTINGS_ID },
    update: {},
    create: { id: SETTINGS_ID, ...DEFAULTS },
  });
}

export interface UpdateSettingsInput {
  themePreset?: string;
  layoutPreset?: string;
}

/** Updates the venue's UI settings. Rejects an unknown preset id rather than silently accepting it — a typo here would otherwise quietly break the UI for every connected terminal. */
export async function updateSystemSettings(input: UpdateSettingsInput): Promise<SystemSettings> {
  if (input.themePreset !== undefined && !THEME_PRESETS.includes(input.themePreset as ThemePreset)) {
    throw new InvalidSettingsError(
      `Unknown theme preset "${input.themePreset}". Valid presets: ${THEME_PRESETS.join(", ")}.`
    );
  }
  if (input.layoutPreset !== undefined && !LAYOUT_PRESETS.includes(input.layoutPreset as LayoutPreset)) {
    throw new InvalidSettingsError(
      `Unknown layout preset "${input.layoutPreset}". Valid presets: ${LAYOUT_PRESETS.join(", ")}.`
    );
  }

  return prisma.systemSettings.upsert({
    where: { id: SETTINGS_ID },
    update: { ...input },
    create: { id: SETTINGS_ID, ...DEFAULTS, ...input },
  });
}
