// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";
import { TableQrSheet, type QrTable } from "./TableQrSheet";

const inputClass =
  "mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]";

/** Manager Settings -> Venue Layout: the Floor Plan Setup modal, and printing table QR codes. */
export function VenueLayoutView() {
  const openFloorPlanSetup = useStore((s) => s.openFloorPlanSetup);
  const tables = useStore((s) => s.tables);
  const { requestAction, modal } = usePrivilegedAction();
  const [tableCount, setTableCount] = useState("");
  const [baseUrl, setBaseUrl] = useState(window.location.origin);
  const [breweryName, setBreweryName] = useState("");
  const [sheet, setSheet] = useState<QrTable[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTableCount((current) => current || String(Math.max(10, ...tables.map((t) => t.tableNumber))));
  }, [tables]);

  useEffect(() => {
    api.getVenueSettings().then((s) => setBreweryName(s.breweryName)).catch(() => {});
  }, []);

  async function handleMakeCodes() {
    const count = Number(tableCount);
    setError(null);
    try {
      await requestAction("Print table QR codes", async (creds) => {
        setSheet(await api.getTableQrCodes(count, creds));
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  const validCount = Number.isInteger(Number(tableCount)) && Number(tableCount) >= 1 && Number(tableCount) <= 200;

  return (
    <div className="max-w-xl">
      {modal}
      <h2 className="mb-5 text-lg font-bold text-[var(--pos-text)]">Venue Layout</h2>

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Floor Plan</p>
      <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
        Place tables and bar seats on a map — staff then open or find a tab by tapping the map instead of a flat
        list. Infrequent venue setup, same category as Tap Setup.
      </p>
      <button
        type="button"
        data-testid="open-floor-plan-setup"
        onClick={openFloorPlanSetup}
        className="mb-6 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-4 py-2 text-sm
          font-semibold text-[var(--pos-text)] hover:border-[var(--pos-accent)]"
      >
        Floor Plan Setup
      </button>

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Table QR codes</p>
      <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
        One code per table: guests scan it to see what's on, order and pay. Printing again keeps every code the same,
        so stickers already on tables keep working.
      </p>
      {error && (
        <p role="alert" className="mb-2 text-sm text-[var(--pos-danger)]">
          {error}
        </p>
      )}
      <label className="mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]">
        How many tables (numbered from 1)
        <input
          type="number"
          min={1}
          max={200}
          data-testid="qr-table-count"
          value={tableCount}
          onChange={(e) => setTableCount(e.target.value)}
          className={inputClass}
        />
      </label>
      <label className="mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]">
        Address guests' phones open
        <input type="text" data-testid="qr-base-url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value.replace(/\/+$/, ""))} className={inputClass} />
        <span className="mt-1 block font-normal">
          The address of this server as guests reach it, usually http://taproom.local, or your https:// address once HTTPS is set up.
        </span>
      </label>
      <button
        type="button"
        data-testid="qr-make-codes"
        disabled={!validCount || !baseUrl}
        onClick={handleMakeCodes}
        className="w-full rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-4 py-2 text-sm font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40"
      >
        Make QR codes to print
      </button>

      {sheet && <TableQrSheet tables={sheet} baseUrl={baseUrl} breweryName={breweryName} onClose={() => setSheet(null)} />}
    </div>
  );
}
