// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { Check } from "lucide-react";
import { useTheme } from "../theme/ThemeProvider";
import { THEME_PRESETS, THEME_META, LAYOUT_PRESETS, LAYOUT_META } from "../theme/themes";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";
import type { LayoutPreset, ThemePreset } from "../types";

/**
 * Manager Settings -> Appearance. Changes here are venue-wide, not a
 * personal preference: picking a theme/layout here calls
 * useTheme().setTheme/setLayout, which PATCHes the one global
 * SystemSettings row and broadcasts it to every connected terminal —
 * including this one, which updates the same way as everyone else once
 * the system_config_updated event comes back over the socket (see
 * ThemeProvider.tsx). That round trip is normally near-instant, but the
 * "Saving..." state below covers the gap honestly rather than assuming
 * an optimistic update that could drift from what other terminals see.
 */
export function AppearanceView() {
  const { theme, layout, setTheme, setLayout } = useTheme();
  const [savingTheme, setSavingTheme] = useState<ThemePreset | null>(null);
  const [savingLayout, setSavingLayout] = useState<LayoutPreset | null>(null);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  // A run failure (wrong password, missing privilege) is shown inline in
  // the step-up modal itself, which stays open so staff can correct and
  // retry the same pending action — see PrivilegedActionModal.tsx. Only
  // cancellation reaches this catch, and that's a no-op by design: staff
  // just closed the login prompt, nothing went wrong.
  async function handleThemeClick(preset: ThemePreset) {
    if (preset === theme) return;
    setSavingTheme(preset);
    try {
      await requestAction("Change theme", (creds) => setTheme(preset, creds));
    } catch {
      // cancelled — nothing to do
    } finally {
      setSavingTheme(null);
    }
  }

  async function handleLayoutClick(preset: LayoutPreset) {
    if (preset === layout) return;
    setSavingLayout(preset);
    try {
      await requestAction("Change layout", (creds) => setLayout(preset, creds));
    } catch {
      // cancelled — nothing to do
    } finally {
      setSavingLayout(null);
    }
  }

  return (
    <div>
      {privilegedActionModal}
      <h2 className="mb-1 text-lg font-bold text-[var(--pos-text)]">Appearance</h2>
      <p className="mb-5 text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">
        UI &amp; Workflows
      </p>

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Theme (applies to every terminal)</p>
      <div className="mb-5 grid max-w-xl grid-cols-3 gap-2">
        {THEME_PRESETS.map((preset) => {
          const meta = THEME_META[preset];
          const active = theme === preset;
          return (
            <button
              key={preset}
              type="button"
              data-testid={`theme-option-${preset}`}
              aria-pressed={active}
              disabled={savingTheme !== null}
              onClick={() => handleThemeClick(preset)}
              className={`flex flex-col items-center gap-2 rounded-[var(--pos-radius)] border p-3 text-xs font-semibold
                disabled:opacity-60 ${
                  active ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"
                }`}
            >
              <span
                className="flex h-8 w-8 items-center justify-center rounded-full"
                style={{ backgroundColor: meta.swatch }}
              >
                {active && <Check size={14} color={meta.accent} />}
              </span>
              <span className="text-[var(--pos-text)]">
                {savingTheme === preset ? "Saving..." : meta.label}
              </span>
            </button>
          );
        })}
      </div>

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Layout (applies to every terminal)</p>
      <div className="grid max-w-xl grid-cols-2 gap-2">
        {LAYOUT_PRESETS.map((preset) => {
          const meta = LAYOUT_META[preset];
          const active = layout === preset;
          return (
            <button
              key={preset}
              type="button"
              data-testid={`layout-option-${preset}`}
              aria-pressed={active}
              disabled={savingLayout !== null}
              onClick={() => handleLayoutClick(preset)}
              className={`rounded-[var(--pos-radius-control)] border p-3 text-left text-xs disabled:opacity-60 ${
                active ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"
              }`}
            >
              <p className="mb-1 font-semibold text-[var(--pos-text)]">
                {savingLayout === preset ? "Saving..." : meta.label}
              </p>
              <p className="text-[var(--pos-text-muted)]">{meta.description}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
