// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { LayoutPreset, ThemePreset } from "../types";

// The ids are stored in every venue's settings row, so they keep the
// names of the systems each preset resembles; labels are what staff see
// and stay generic (docs/staff-guide.md#themes-and-layouts says which
// is which).

export const THEME_PRESETS: ThemePreset[] = ["toast-dark", "square-light", "clover-tactile"];

export const THEME_META: Record<ThemePreset, { label: string; swatch: string; accent: string }> = {
  "toast-dark": { label: "Charcoal", swatch: "#1E1E1E", accent: "#FF6B00" },
  "square-light": { label: "Daylight", swatch: "#F7F7F7", accent: "#006AFF" },
  "clover-tactile": { label: "Meadow", swatch: "#F2F4F3", accent: "#18804A" },
};

export const LAYOUT_PRESETS: LayoutPreset[] = ["toast", "square"];

export const LAYOUT_META: Record<LayoutPreset, { label: string; description: string }> = {
  toast: { label: "Side Bill", description: "Category rail on the left, the bill always open on the right." },
  square: { label: "Top Tabs", description: "Category tabs across the top, the bill in a drawer you can hide." },
};
