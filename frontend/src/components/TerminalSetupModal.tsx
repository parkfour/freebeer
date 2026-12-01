// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { getTerminalSettings, setTerminalSettings, detectTouchCapable } from "../lib/terminalSettings";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";

/**
 * Shown on load when this terminal has no stored settings yet, or the
 * detected touch-capability disagrees with what's stored (hardware
 * detection is only ever a suggestion staff confirm — see
 * terminalSettings.ts). Confirms touch/non-touch and, when touch, sets
 * the unlock PIN the checkout kiosk gates on. Saving goes through the
 * same step-up as every other consequential settings change in this
 * app — see backend routes/adminFeatureFlags.ts's
 * POST /verify-staff-credentials for why a real server check backs
 * this even though the setting itself lives only in this browser.
 */
export function TerminalSetupModal() {
  const [dismissed, setDismissed] = useState(false);
  const [touchCapable, setTouchCapableInput] = useState(false);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const stored = getTerminalSettings();
  const detected = detectTouchCapable();
  const needsSetup = !dismissed && (stored === null || stored.touchCapable !== detected);

  useEffect(() => {
    if (needsSetup) {
      setTouchCapableInput(stored?.touchCapable ?? detected);
      setPin(stored?.pin ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsSetup]);

  if (!needsSetup) return null;

  async function handleSave() {
    setError(null);
    if (touchCapable && pin.trim().length < 4) {
      setError("Set a PIN of at least 4 digits for a touch-capable terminal.");
      return;
    }
    try {
      await requestAction("Save terminal setup", async (creds) => {
        await api.verifyStaffCredentials(creds);
        setTerminalSettings({ touchCapable, pin: touchCapable ? pin.trim() : null });
        setDismissed(true);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  return (
    <>
      {privilegedActionModal}
      <div role="dialog" aria-modal="true" aria-label="Terminal Setup" className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4">
        <div className="w-full max-w-sm rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5">
          <h2 className="mb-1 text-lg font-bold text-[var(--pos-text)]">Terminal Setup</h2>
          <p className="mb-4 text-sm text-[var(--pos-text-muted)]">
            {stored === null
              ? "First time on this device — confirm how it's set up."
              : `This device looks ${detected ? "touch-capable" : "non-touch"} now, different from what's saved. Confirm below.`}
          </p>

          {error && (
            <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
              {error}
            </p>
          )}

          <p className="mb-2 text-xs font-semibold text-[var(--pos-text-muted)]">Does this device have a touchscreen?</p>
          <div className="mb-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="terminal-setup-touch-yes"
              aria-pressed={touchCapable}
              onClick={() => setTouchCapableInput(true)}
              className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                touchCapable ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              Yes
            </button>
            <button
              type="button"
              data-testid="terminal-setup-touch-no"
              aria-pressed={!touchCapable}
              onClick={() => setTouchCapableInput(false)}
              className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                !touchCapable ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              No
            </button>
          </div>

          {touchCapable && (
            <label className="mb-4 block text-xs font-semibold text-[var(--pos-text-muted)]">
              Unlock PIN (used to return to the register after the checkout kiosk)
              <input
                type="password"
                inputMode="numeric"
                data-testid="terminal-setup-pin"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                  px-3 py-2 text-sm text-[var(--pos-text)]"
              />
            </label>
          )}

          <button
            type="button"
            data-testid="terminal-setup-save"
            onClick={handleSave}
            className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2.5 text-sm font-bold text-[var(--pos-accent-contrast)]"
          >
            Save
          </button>
        </div>
      </div>
    </>
  );
}
