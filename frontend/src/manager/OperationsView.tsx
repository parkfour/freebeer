// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { useStore } from "../store/useStore";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";
import { api } from "../lib/api";
import type { KitchenTicketMode } from "../types";

const KITCHEN_TICKET_MODES: { key: KitchenTicketMode; label: string }[] = [
  { key: "TABLET", label: "Tablet" },
  { key: "PRINTER", label: "Printer" },
  { key: "BOTH", label: "Both" },
];

/** Manager Settings -> Operations: operating-mode toggles, pour-size toggles, and kitchen routing. */
export function OperationsView() {
  const featureFlags = useStore((s) => s.featureFlags);
  const setFeatureFlags = useStore((s) => s.setFeatureFlags);
  const [savingFlag, setSavingFlag] = useState(false);
  const [kitchenPrinterIpInput, setKitchenPrinterIpInput] = useState("");
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  useEffect(() => {
    setKitchenPrinterIpInput(featureFlags?.kitchenPrinterIp ?? "");
  }, [featureFlags?.kitchenPrinterIp]);

  async function handleToggleFeature(
    key:
      | "tableServiceEnabled"
      | "atTableOrderingEnabled"
      | "kitchenEnabled"
      | "flightsEnabled"
      | "crowlersEnabled"
      | "growlersEnabled"
      | "halfPoursEnabled"
      | "quarterPoursEnabled",
    current: boolean,
    label: string
  ) {
    setSavingFlag(true);
    try {
      await requestAction(`Turn ${current ? "off" : "on"} ${label}`, async (creds) => {
        const updated = await api.updateFeatureFlags({ [key]: !current }, creds);
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  async function handleTabModeClick(floorPlanEnabled: boolean) {
    if (!featureFlags || floorPlanEnabled === featureFlags.floorPlanEnabled) return;
    setSavingFlag(true);
    try {
      await requestAction(floorPlanEnabled ? "Open tabs at bar seats and tables" : "Switch to just tabs", async (creds) => {
        const updated = await api.updateFeatureFlags({ floorPlanEnabled }, creds);
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  async function handleKitchenTicketModeClick(mode: KitchenTicketMode) {
    if (!featureFlags || mode === featureFlags.kitchenTicketMode) return;
    setSavingFlag(true);
    try {
      await requestAction("Change kitchen ticket mode", async (creds) => {
        const updated = await api.updateFeatureFlags({ kitchenTicketMode: mode }, creds);
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  async function handleSaveKitchenPrinterIp() {
    setSavingFlag(true);
    try {
      await requestAction("Set kitchen printer IP", async (creds) => {
        const updated = await api.updateFeatureFlags({ kitchenPrinterIp: kitchenPrinterIpInput }, creds);
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  return (
    <div className="max-w-xl">
      {privilegedActionModal}
      <h2 className="mb-5 text-lg font-bold text-[var(--pos-text)]">Operations</h2>

      {!featureFlags && <p className="text-sm text-[var(--pos-text-muted)]">Loading...</p>}

      {featureFlags && (
        <>
          <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">How tabs are opened</p>
          <div className="mb-2 grid grid-cols-2 gap-2">
            {(
              [
                { floorPlan: false, label: "Just tabs", testId: "tab-mode-tabs" },
                { floorPlan: true, label: "At bar seats & tables", testId: "tab-mode-tables" },
              ]
            ).map(({ floorPlan, label, testId }) => {
              const active = featureFlags.floorPlanEnabled === floorPlan;
              return (
                <button
                  key={testId}
                  type="button"
                  data-testid={testId}
                  aria-pressed={active}
                  disabled={savingFlag}
                  onClick={() => handleTabModeClick(floorPlan)}
                  className={`rounded-[var(--pos-radius-control)] border p-3 text-sm font-semibold disabled:opacity-60 ${
                    active ? "border-[var(--pos-accent)] text-[var(--pos-accent)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="mb-4 text-xs text-[var(--pos-text-muted)]">
            {featureFlags.floorPlanEnabled
              ? "Staff open a tab by tapping a bar seat or table on the floor map. If the map was empty, it now has 4 bar seats and 4 tables to start: rearrange them in Venue Layout → Floor Plan Setup."
              : "Staff open a tab with the New Tab button, no seats or tables needed. Choose bar seats & tables to get a floor map (and table QR codes)."}
          </p>

          <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Operating Mode</p>
          <div className="mb-4 flex flex-col gap-2">
            {(
              [
                { key: "tableServiceEnabled" as const, label: "Table service", value: featureFlags.tableServiceEnabled },
                { key: "atTableOrderingEnabled" as const, label: "At-table (guest QR) ordering", value: featureFlags.atTableOrderingEnabled },
                { key: "kitchenEnabled" as const, label: "Kitchen routing", value: featureFlags.kitchenEnabled },
              ]
            ).map(({ key, label, value }) => (
              <button
                key={key}
                type="button"
                data-testid={`feature-flag-${key}`}
                aria-pressed={value}
                disabled={savingFlag}
                onClick={() => handleToggleFeature(key, value, label)}
                className={`flex items-center justify-between rounded-[var(--pos-radius-control)] border p-3 text-left text-sm
                  disabled:opacity-60 ${value ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"}`}
              >
                <span className="text-[var(--pos-text)]">{label}</span>
                <span className={value ? "font-semibold text-[var(--pos-accent)]" : "text-[var(--pos-text-muted)]"}>
                  {value ? "On" : "Off"}
                </span>
              </button>
            ))}
          </div>

          <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">
            Pour Sizes <span className="font-normal text-[var(--pos-text-muted)]">(full pour is never disableable)</span>
          </p>
          <div className="mb-4 flex flex-col gap-2">
            {(
              [
                { key: "flightsEnabled" as const, label: "Flights", value: featureFlags.flightsEnabled },
                { key: "crowlersEnabled" as const, label: "Crowlers", value: featureFlags.crowlersEnabled },
                { key: "growlersEnabled" as const, label: "Growlers", value: featureFlags.growlersEnabled },
                { key: "halfPoursEnabled" as const, label: "Half Pours", value: featureFlags.halfPoursEnabled },
                { key: "quarterPoursEnabled" as const, label: "Quarter Pours", value: featureFlags.quarterPoursEnabled },
              ]
            ).map(({ key, label, value }) => (
              <button
                key={key}
                type="button"
                data-testid={`feature-flag-${key}`}
                aria-pressed={value}
                disabled={savingFlag}
                onClick={() => handleToggleFeature(key, value, label)}
                className={`flex items-center justify-between rounded-[var(--pos-radius-control)] border p-3 text-left text-sm
                  disabled:opacity-60 ${value ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"}`}
              >
                <span className="text-[var(--pos-text)]">{label}</span>
                <span className={value ? "font-semibold text-[var(--pos-accent)]" : "text-[var(--pos-text-muted)]"}>
                  {value ? "On" : "Off"}
                </span>
              </button>
            ))}
          </div>

          <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Kitchen ticket mode</p>
          <div className="mb-3 grid grid-cols-3 gap-2">
            {KITCHEN_TICKET_MODES.map(({ key, label }) => {
              const active = featureFlags.kitchenTicketMode === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`kitchen-ticket-mode-${key}`}
                  aria-pressed={active}
                  disabled={savingFlag}
                  onClick={() => handleKitchenTicketModeClick(key)}
                  className={`rounded-[var(--pos-radius-control)] border p-2 text-xs font-semibold disabled:opacity-60 ${
                    active ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <label className="mb-1 block text-xs font-semibold text-[var(--pos-text-muted)]">
            Kitchen printer IP
            <div className="mt-1 flex gap-2">
              <input
                type="text"
                placeholder="192.168.1.x"
                data-testid="kitchen-printer-ip-input"
                value={kitchenPrinterIpInput}
                onChange={(e) => setKitchenPrinterIpInput(e.target.value)}
                className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                  px-3 py-2 text-sm text-[var(--pos-text)]"
              />
              <button
                type="button"
                data-testid="kitchen-printer-ip-save"
                disabled={savingFlag}
                onClick={handleSaveKitchenPrinterIp}
                className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2 text-sm
                  font-semibold text-[var(--pos-text)] disabled:opacity-60"
              >
                Save
              </button>
            </div>
          </label>
        </>
      )}
    </div>
  );
}
