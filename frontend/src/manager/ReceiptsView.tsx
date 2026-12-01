// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";
import { api } from "../lib/api";
import type { VenueSettings } from "../types";

const inputClass =
  "mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]";
const labelClass = "mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]";

/** Manager Settings -> Receipts & Printer: the receipt header and where receipts print. */
export function ReceiptsView() {
  const { requestAction, modal } = usePrivilegedAction();
  const [form, setForm] = useState<VenueSettings | null>(null);
  const [saved, setSaved] = useState<VenueSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .getVenueSettings()
      .then((s) => {
        setSaved(s);
        setForm(s);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn't load receipt settings."));
  }, []);

  async function handleSave() {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      await requestAction("Save receipt and printer settings", async (creds) => {
        const updated = await api.updateVenueSettings(form, creds);
        setSaved(updated);
        setForm(updated);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof VenueSettings, label: string, hint?: string) => (
    <label className={labelClass}>
      {label}
      <input
        type="text"
        data-testid={`receipts-${key}`}
        value={form?.[key] ?? ""}
        onChange={(e) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f))}
        className={inputClass}
      />
      {hint && <span className="mt-1 block font-normal">{hint}</span>}
    </label>
  );

  const changed = form && saved && (Object.keys(form) as (keyof VenueSettings)[]).some((k) => form[k] !== saved[k]);

  return (
    <div className="max-w-xl">
      {modal}
      <h2 className="mb-5 text-lg font-bold text-[var(--pos-text)]">Receipts &amp; Printer</h2>
      {error && (
        <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
          {error}
        </p>
      )}
      {form && (
        <>
          {field("breweryName", "Brewery name (top of every receipt)")}
          {field("breweryAddress", "Address (under the name)")}
          {field(
            "printerIp",
            "Receipt printer address",
            "Print the printer's self-test page (hold its feed button while switching it on) and copy the IP address, e.g. 192.168.1.51. Receipts that couldn't print are sent to the new address."
          )}
          <button
            type="button"
            data-testid="receipts-save"
            disabled={busy || !changed}
            onClick={handleSave}
            className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-4 py-2 text-sm font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40"
          >
            {busy ? "Saving..." : "Save"}
          </button>
        </>
      )}
    </div>
  );
}
