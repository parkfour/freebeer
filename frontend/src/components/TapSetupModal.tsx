// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import type { PourSizeType, Tap } from "../types";

interface TapFormState {
  tapNumber: number;
  beerName: string;
  style: string;
  abv: number;
  kegCapacityOz: number;
  finalGravity?: number;
  temperatureC?: number;
  fullPourVolumeOz: number;
  fullPourPrice: number;
  halfPourPrice?: number;
  quarterPourPrice?: number;
  crowlerPrice?: number;
  growlerPrice?: number;
  flightPrice?: number;
}

function emptyForm(): TapFormState {
  return {
    tapNumber: 1,
    beerName: "",
    style: "",
    abv: 5,
    kegCapacityOz: 1984,
    finalGravity: 1.012,
    temperatureC: 3.0,
    fullPourVolumeOz: 16,
    fullPourPrice: 7,
  };
}

const OPTIONAL_SIZES: {
  key: "halfPourPrice" | "quarterPourPrice" | "crowlerPrice" | "growlerPrice" | "flightPrice";
  flagKey: "halfPoursEnabled" | "quarterPoursEnabled" | "crowlersEnabled" | "growlersEnabled" | "flightsEnabled";
  pourSizeType: PourSizeType;
  label: string;
  volume: (fullPourVolumeOz: number) => number;
}[] = [
  { key: "halfPourPrice", flagKey: "halfPoursEnabled", pourSizeType: "HALF_POUR", label: "Half Pour", volume: (v) => v / 2 },
  { key: "quarterPourPrice", flagKey: "quarterPoursEnabled", pourSizeType: "QUARTER_POUR", label: "Quarter Pour", volume: (v) => v / 4 },
  { key: "crowlerPrice", flagKey: "crowlersEnabled", pourSizeType: "CROWLER", label: "Crowler", volume: () => 32 },
  { key: "growlerPrice", flagKey: "growlersEnabled", pourSizeType: "GROWLER", label: "Growler", volume: () => 64 },
  { key: "flightPrice", flagKey: "flightsEnabled", pourSizeType: "FLIGHT", label: "Flight", volume: () => 4 },
];

/**
 * Owner reporting's twin for tap setup — same list->form modal skeleton
 * as PricingRulesModal. This is the real, ongoing mechanism for
 * configuring a tap's sellable pour sizes (installing a new tap or
 * changing a keg to a different beer) — Toast import is a one-time/rare
 * catalog bootstrap, not this. All 5 optional sizes are always shown
 * here regardless of their venue-wide toggle in Manager Settings
 * (disabled just hints in the label) — hiding a disabled size's field
 * entirely would mean saving this form deletes its price the moment
 * someone happens to flip that flag off, which isn't what "disabled"
 * should do to configuration that already exists.
 */
export function TapSetupModal() {
  const isOpen = useStore((s) => s.tapSetupOpen);
  const close = useStore((s) => s.closeTapSetup);
  const taps = useStore((s) => s.taps);
  const items = useStore((s) => s.items);
  const featureFlags = useStore((s) => s.featureFlags);
  const setTaps = useStore((s) => s.setTaps);
  const setItems = useStore((s) => s.setItems);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null | "new">(null);
  const [form, setForm] = useState<TapFormState>(emptyForm());
  const [saving, setSaving] = useState(false);

  if (!isOpen) return null;

  function startCreate() {
    const nextTapNumber = taps.reduce((max, t) => Math.max(max, t.tapNumber), 0) + 1;
    setForm({ ...emptyForm(), tapNumber: nextTapNumber });
    setEditingId("new");
    setError(null);
  }

  function startEdit(tap: Tap) {
    const variantsForTap = items.flatMap((i) => i.variants).filter((v) => v.associatedTapId === tap.id);
    const byType = Object.fromEntries(variantsForTap.map((v) => [v.pourSizeType, v]));
    const full = byType.FULL_POUR;
    setForm({
      tapNumber: tap.tapNumber,
      beerName: tap.beerName,
      style: tap.style,
      abv: tap.abv,
      kegCapacityOz: tap.kegCapacityOz,
      finalGravity: tap.finalGravity ?? 1.012,
      temperatureC: tap.temperatureC ?? 3.0,
      fullPourVolumeOz: full ? Number(full.volumeOz) : 16,
      fullPourPrice: full ? Number(full.price) : 7,
      halfPourPrice: byType.HALF_POUR ? Number(byType.HALF_POUR.price) : undefined,
      quarterPourPrice: byType.QUARTER_POUR ? Number(byType.QUARTER_POUR.price) : undefined,
      crowlerPrice: byType.CROWLER ? Number(byType.CROWLER.price) : undefined,
      growlerPrice: byType.GROWLER ? Number(byType.GROWLER.price) : undefined,
      flightPrice: byType.FLIGHT ? Number(byType.FLIGHT.price) : undefined,
    });
    setEditingId(tap.id);
    setError(null);
  }

  function toggleOptionalSize(key: (typeof OPTIONAL_SIZES)[number]["key"], defaultPrice: number) {
    setForm((f) => ({ ...f, [key]: f[key] === undefined ? defaultPrice : undefined }));
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await requestAction(editingId === "new" ? "Create tap" : "Update tap", async (creds) => {
        const tapFields = {
          tapNumber: form.tapNumber,
          beerName: form.beerName,
          style: form.style,
          abv: form.abv,
          kegCapacityOz: form.kegCapacityOz,
          finalGravity: form.finalGravity,
          temperatureC: form.temperatureC,
        };
        const tap = editingId === "new" ? await api.createTap(tapFields, creds) : await api.updateTap(editingId!, tapFields, creds);
        await api.setTapPourSizes(
          tap.id,
          {
            beerName: form.beerName,
            fullPour: { volumeOz: form.fullPourVolumeOz, price: form.fullPourPrice },
            halfPourPrice: form.halfPourPrice,
            quarterPourPrice: form.quarterPourPrice,
            crowlerPrice: form.crowlerPrice,
            growlerPrice: form.growlerPrice,
            flightPrice: form.flightPrice,
          },
          creds
        );
        const [freshTaps, freshItems] = await Promise.all([api.getTaps(), api.getItems()]);
        setTaps(freshTaps);
        setItems(freshItems);
        setEditingId(null);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const isEditing = editingId !== null;

  return (
    <>
      {privilegedActionModal}
      <div role="dialog" aria-modal="true" aria-label="Tap Setup" className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4" onClick={close}>
        <div
          className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--pos-text)]">Tap Setup</h2>
            <button type="button" onClick={close} aria-label="Close">
              <X size={20} className="text-[var(--pos-text-muted)]" />
            </button>
          </div>

          {error && (
            <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
              {error}
            </p>
          )}

          {!isEditing && (
            <>
              <button
                type="button"
                data-testid="tap-setup-new"
                onClick={startCreate}
                className="mb-4 rounded-[var(--pos-radius-control)] border border-[var(--pos-accent)] px-4 py-2 text-sm font-semibold text-[var(--pos-accent)]"
              >
                New Tap
              </button>

              <div className="space-y-2">
                {[...taps].sort((a, b) => a.tapNumber - b.tapNumber).map((tap) => (
                  <div key={tap.id} data-testid={`tap-setup-${tap.id}`} className="flex items-center justify-between rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3">
                    <div>
                      <span className="font-semibold text-[var(--pos-text)]">
                        Tap {tap.tapNumber} — {tap.beerName || "(unset)"}
                      </span>
                      <p className="text-xs text-[var(--pos-text-muted)]">{tap.style}</p>
                    </div>
                    <button
                      type="button"
                      data-testid={`tap-setup-${tap.id}-edit`}
                      onClick={() => startEdit(tap)}
                      className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5 text-xs font-semibold text-[var(--pos-text)]"
                    >
                      Set up / Change keg
                    </button>
                  </div>
                ))}
                {taps.length === 0 && <p className="text-sm text-[var(--pos-text-muted)]">No taps yet.</p>}
              </div>
            </>
          )}

          {isEditing && (
            <div>
              <div className="mb-3 grid grid-cols-2 gap-2">
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Tap number
                  <input
                    type="number"
                    data-testid="tap-setup-tap-number"
                    value={form.tapNumber}
                    onChange={(e) => setForm((f) => ({ ...f, tapNumber: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  ABV %
                  <input
                    type="number"
                    step={0.1}
                    data-testid="tap-setup-abv"
                    value={form.abv}
                    onChange={(e) => setForm((f) => ({ ...f, abv: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
              </div>

              <label className="mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]">
                Beer name
                <input
                  type="text"
                  data-testid="tap-setup-beer-name"
                  value={form.beerName}
                  onChange={(e) => setForm((f) => ({ ...f, beerName: e.target.value }))}
                  className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                />
              </label>

              <div className="mb-3 grid grid-cols-2 gap-2">
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Style
                  <input
                    type="text"
                    data-testid="tap-setup-style"
                    value={form.style}
                    onChange={(e) => setForm((f) => ({ ...f, style: e.target.value }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Keg capacity (oz)
                  <input
                    type="number"
                    data-testid="tap-setup-keg-capacity"
                    value={form.kegCapacityOz}
                    onChange={(e) => setForm((f) => ({ ...f, kegCapacityOz: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
              </div>

              <div className="mb-3 grid grid-cols-2 gap-2">
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Final Gravity (FG)
                  <input
                    type="number"
                    step="0.001"
                    data-testid="tap-setup-final-gravity"
                    value={form.finalGravity ?? 1.012}
                    onChange={(e) => setForm((f) => ({ ...f, finalGravity: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Draught Temp (°C)
                  <input
                    type="number"
                    step="0.5"
                    data-testid="tap-setup-temperature-c"
                    value={form.temperatureC ?? 3.0}
                    onChange={(e) => setForm((f) => ({ ...f, temperatureC: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
              </div>

              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">Full Pour (never disableable)</p>
              <div className="mb-4 grid grid-cols-2 gap-2">
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Volume (oz)
                  <input
                    type="number"
                    data-testid="tap-setup-full-pour-volume"
                    value={form.fullPourVolumeOz}
                    onChange={(e) => setForm((f) => ({ ...f, fullPourVolumeOz: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
                <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                  Price
                  <input
                    type="number"
                    step={0.01}
                    data-testid="tap-setup-full-pour-price"
                    value={form.fullPourPrice}
                    onChange={(e) => setForm((f) => ({ ...f, fullPourPrice: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                  />
                </label>
              </div>

              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">Other sizes (optional)</p>
              <div className="mb-4 space-y-2">
                {OPTIONAL_SIZES.map(({ key, flagKey, label, volume }) => {
                  const offered = form[key] !== undefined;
                  const disabledVenueWide = featureFlags?.[flagKey] === false;
                  return (
                    <div key={key} className="flex items-center gap-2 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-2">
                      <button
                        type="button"
                        data-testid={`tap-setup-offer-${key}`}
                        aria-pressed={offered}
                        onClick={() => toggleOptionalSize(key, 0)}
                        className={`rounded-[var(--pos-radius-control)] border px-3 py-1.5 text-xs font-semibold ${offered ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"}`}
                      >
                        {offered ? "Offering" : "Not offered"}
                      </button>
                      <span className="flex-1 text-sm text-[var(--pos-text)]">
                        {label}{" "}
                        <span className="text-xs text-[var(--pos-text-muted)]">({volume(form.fullPourVolumeOz)}oz)</span>
                        {disabledVenueWide && <span className="ml-1 text-xs text-[var(--pos-warning)]">— disabled venue-wide</span>}
                      </span>
                      {offered && (
                        <input
                          type="number"
                          step={0.01}
                          data-testid={`tap-setup-${key}`}
                          value={form[key] ?? 0}
                          onChange={(e) => setForm((f) => ({ ...f, [key]: Number(e.target.value) }))}
                          className="w-24 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-2 py-1.5 text-sm text-[var(--pos-text)]"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm font-semibold text-[var(--pos-text)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="tap-setup-save"
                  disabled={saving}
                  onClick={handleSave}
                  className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2 text-sm font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
