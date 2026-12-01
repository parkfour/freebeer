// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import type { CashDrawerConfig, CashDrawerModelPreset } from "../types";

type SetupMode = "preset" | "manual";

/**
 * Cash drawer hardware setup — same privileged-modal pattern as
 * ManagerSettingsModal (this is venue-wide hardware config, not a
 * personal preference). Two ways to configure the drawer: pick a common
 * model from the backend's preset catalog, or enter pulse pin/timing
 * manually for a drawer that isn't in it. There's no separate "complete
 * setup wizard" screen — picking a model/manual config here already
 * flips CashDrawerConfig.configured to true, and CashDrawerPanel is
 * where the first till float actually gets opened (see that component).
 */
export function CashDrawerSetupModal() {
  const isOpen = useStore((s) => s.cashDrawerSetupOpen);
  const close = useStore((s) => s.closeCashDrawerSetup);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [config, setConfig] = useState<CashDrawerConfig | null>(null);
  const [presets, setPresets] = useState<CashDrawerModelPreset[]>([]);
  const [mode, setMode] = useState<SetupMode>("preset");
  const [selectedModel, setSelectedModel] = useState("");
  const [manualPin, setManualPin] = useState("0");
  const [manualOnMs, setManualOnMs] = useState("60");
  const [manualOffMs, setManualOffMs] = useState("120");
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setTestResult(null);
    api
      .getCashDrawerConfig()
      .then(({ config, presets }) => {
        setConfig(config);
        setPresets(presets);
        setSelectedModel(config.modelName ?? presets[0]?.modelName ?? "");
        setManualPin(String(config.pulsePin));
        setManualOnMs(String(config.pulseOnMs));
        setManualOffMs(String(config.pulseOffMs));
        // Default to the preset picker unless the drawer is already
        // configured manually — an unconfigured drawer (modelName null,
        // configured false) should land on the simpler "pick a common
        // model" path, not "manual".
        setMode(config.configured && !config.modelName ? "manual" : "preset");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load cash drawer config."));
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await requestAction("Configure cash drawer", async (creds) => {
        const update =
          mode === "preset"
            ? { modelName: selectedModel }
            : { pulsePin: Number(manualPin), pulseOnMs: Number(manualOnMs), pulseOffMs: Number(manualOffMs) };
        const updated = await api.updateCashDrawerConfig(update, creds);
        setConfig(updated);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleTestKick() {
    setTestResult(null);
    setError(null);
    try {
      await requestAction("Test cash drawer kick", async (creds) => {
        const result = await api.testKickCashDrawer(creds);
        setTestResult(result.kicked ? "Drawer kicked successfully." : `Kick failed: ${result.error ?? "unknown error"}`);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  return (
    <>
      {privilegedActionModal}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cash Drawer Setup"
        className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
        onClick={close}
      >
        <div
          className="w-full max-w-lg rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
            bg-[var(--pos-surface)] p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-1 flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--pos-text)]">Cash Drawer Setup</h2>
            <button type="button" onClick={close} aria-label="Close">
              <X size={20} className="text-[var(--pos-text-muted)]" />
            </button>
          </div>
          <p className="mb-5 text-xs text-[var(--pos-text-muted)]">
            {config?.configured
              ? `Currently configured${config.modelName ? ` as ${config.modelName}` : " manually"} — pin ${config.pulsePin}, ${config.pulseOnMs}/${config.pulseOffMs}ms.`
              : "Not configured yet. Pick a common model or enter pulse settings manually."}
          </p>

          {error && (
            <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
              {error}
            </p>
          )}
          {testResult && <p className="mb-3 text-sm text-[var(--pos-text)]">{testResult}</p>}

          <div className="mb-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="cash-drawer-mode-preset"
              aria-pressed={mode === "preset"}
              onClick={() => setMode("preset")}
              className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                mode === "preset" ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              Common Model
            </button>
            <button
              type="button"
              data-testid="cash-drawer-mode-manual"
              aria-pressed={mode === "manual"}
              onClick={() => setMode("manual")}
              className={`rounded-[var(--pos-radius-control)] border py-2 text-sm font-semibold ${
                mode === "manual" ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
              }`}
            >
              Manual
            </button>
          </div>

          {mode === "preset" ? (
            <label className="mb-5 block text-xs font-semibold text-[var(--pos-text-muted)]">
              Drawer model
              <select
                data-testid="cash-drawer-model-select"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                  bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
              >
                {presets.map((p) => (
                  <option key={p.modelName} value={p.modelName}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="mb-5 grid grid-cols-3 gap-2">
              <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                Pin (0 or 1)
                <input
                  type="number"
                  min={0}
                  max={1}
                  data-testid="cash-drawer-manual-pin"
                  value={manualPin}
                  onChange={(e) => setManualPin(e.target.value)}
                  className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                    bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                />
              </label>
              <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                On (ms)
                <input
                  type="number"
                  min={0}
                  data-testid="cash-drawer-manual-on-ms"
                  value={manualOnMs}
                  onChange={(e) => setManualOnMs(e.target.value)}
                  className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                    bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                />
              </label>
              <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                Off (ms)
                <input
                  type="number"
                  min={0}
                  data-testid="cash-drawer-manual-off-ms"
                  value={manualOffMs}
                  onChange={(e) => setManualOffMs(e.target.value)}
                  className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
                    bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                />
              </label>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="cash-drawer-test-kick"
              disabled={!config?.configured}
              onClick={handleTestKick}
              className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm
                font-semibold text-[var(--pos-text)] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Test Kick
            </button>
            <button
              type="button"
              data-testid="cash-drawer-save"
              disabled={saving}
              onClick={handleSave}
              className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2 text-sm font-bold
                text-[var(--pos-accent-contrast)] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
