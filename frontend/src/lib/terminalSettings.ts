// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The first localStorage use in this app — deliberately: everything
 * else here is server-synced venue state, but "is this specific
 * terminal touch-capable" and "what PIN unlocks it after a customer
 * uses the checkout kiosk" are properties of the physical device, not
 * the venue. No server-side model for either — see ARCHITECTURE.md's
 * checkout kiosk section for why (this app never requires staff
 * sign-in for routine work, so there's no per-user identity to hang a
 * server-side per-terminal setting off of either).
 */

const STORAGE_KEY = "freebeer.terminal";

export interface TerminalSettings {
  touchCapable: boolean;
  /** Unlocks the register after a checkout-kiosk session — required whenever touchCapable is true. */
  pin: string | null;
}

export function getTerminalSettings(): TerminalSettings | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.touchCapable !== "boolean") return null;
    return { touchCapable: parsed.touchCapable, pin: typeof parsed.pin === "string" ? parsed.pin : null };
  } catch {
    return null;
  }
}

export function setTerminalSettings(settings: TerminalSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing / storage disabled — the terminal just re-prompts
    // for setup next load. Not worth surfacing an error for.
  }
}

/** Best-effort real-device signal — `matchMedia`/`maxTouchPoints` can both be wrong on some hardware, which is exactly why this is only ever a *suggestion* staff confirm, never trusted outright. */
export function detectTouchCapable(): boolean {
  const coarsePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const hasTouchPoints = typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 0;
  return coarsePointer || hasTouchPoints;
}
