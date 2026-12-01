// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Common cash drawer models, mapped to the ESC/POS kick pulse they
 * expect — pin 0 or 1 (the printer's two drawer-kick connector pins) and
 * on/off pulse durations in ms. These are the manufacturer's documented
 * defaults for a standard RJ11/RJ12-to-printer wiring; a drawer wired
 * unusually, or one not in this list, is what the "manual" config path
 * (arbitrary pin/onMs/offMs) is for.
 */
export interface CashDrawerModelPreset {
  modelName: string;
  label: string;
  pin: 0 | 1;
  onMs: number;
  offMs: number;
}

export const CASH_DRAWER_MODEL_PRESETS: CashDrawerModelPreset[] = [
  { modelName: "APG_VASARIO", label: "APG Vasario Series", pin: 0, onMs: 60, offMs: 120 },
  { modelName: "MMF_VAL_U_LINE", label: "MMF Val-u Line", pin: 0, onMs: 100, offMs: 100 },
  { modelName: "STAR_CD3", label: "Star Micronics CD3-1616", pin: 0, onMs: 50, offMs: 200 },
  { modelName: "GENERIC", label: "Generic / Other (standard RJ11)", pin: 0, onMs: 60, offMs: 120 },
];

export function findCashDrawerModelPreset(modelName: string): CashDrawerModelPreset | undefined {
  return CASH_DRAWER_MODEL_PRESETS.find((p) => p.modelName === modelName);
}
