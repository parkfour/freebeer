// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState, useEffect } from "react";
import {
  Wifi,
  Scale as ScaleIcon,
  Plus,
  RefreshCw,
  Trash2,
  Sliders,
  CheckCircle2,
  ArrowUpCircle,
} from "lucide-react";
import { api } from "../lib/api";
import { getSocket, SOCKET_EVENTS } from "../lib/socket";
import type { Scale, ScaleWifiConfig, ScaleWifiSummary, Tap } from "../types";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";
import { AddScaleModal } from "./AddScaleModal";

// A scale announces itself every 5 minutes (HEARTBEAT_INTERVAL_MS in
// esp32-scale.ino) and its readings refresh lastSeenAt every 5 seconds,
// so a scale is offline once it misses a heartbeat, with a minute of slack.
const ONLINE_WITHIN_MS = 6 * 60 * 1000;

export function ScalesView() {
  const { requestAction, modal: privilegedModal } = usePrivilegedAction();

  const [scales, setScales] = useState<Scale[]>([]);
  // Re-render once a minute so a scale that goes silent flips to offline
  // without waiting for some unrelated update.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const [taps, setTaps] = useState<Tap[]>([]);
  const [wifiConfig, setWifiConfig] = useState<ScaleWifiSummary>({ ssid: null, hasPassword: false });
  const [wifiForm, setWifiForm] = useState<ScaleWifiConfig>({ ssid: "", password: "" });
  const [wifiSaved, setWifiSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [otaStatus, setOtaStatus] = useState<Record<string, "idle" | "updating" | "success" | "error">>({});
  const [editingPhysicalTapId, setEditingPhysicalTapId] = useState<string | null>(null);
  const [fgValue, setFgValue] = useState<string>("");
  const [tempValue, setTempValue] = useState<string>("");
  const [emptyKegValue, setEmptyKegValue] = useState<string>("");

  async function loadData() {
    try {
      const [scalesData, tapsData, wifiData] = await Promise.all([
        api.getScales(),
        api.getTaps(),
        api.getScaleWifiConfig(),
      ]);
      setScales(scalesData);
      setTaps(tapsData);
      setWifiConfig(wifiData);
      setWifiForm({ ssid: wifiData.ssid ?? "", password: "" });
    } catch (err) {
      console.error("Failed to load scales data:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();

    const socket = getSocket();
    function onScalesUpdated() {
      api.getScales().then(setScales).catch(() => {});
    }
    function onScaleAnnounced(scale: Scale) {
      setScales((prev) => {
        const idx = prev.findIndex((s) => s.macAddress.toUpperCase() === scale.macAddress.toUpperCase());
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], ...scale };
          return updated;
        }
        return [...prev, scale];
      });
      // Clear updating status for this scale if OTA was running
      setOtaStatus((prev) => ({ ...prev, [scale.id]: "success" }));
    }
    function onVolumeChanged(payload: { tapId: string; remainingOz: number }) {
      setTaps((prev) =>
        prev.map((t) => (t.id === payload.tapId ? { ...t, remainingOz: payload.remainingOz } : t))
      );
    }

    socket.on(SOCKET_EVENTS.SCALES_UPDATED, onScalesUpdated);
    socket.on(SOCKET_EVENTS.SCALE_ANNOUNCED, onScaleAnnounced);
    socket.on(SOCKET_EVENTS.TAP_VOLUME_CHANGED, onVolumeChanged);

    return () => {
      socket.off(SOCKET_EVENTS.SCALES_UPDATED, onScalesUpdated);
      socket.off(SOCKET_EVENTS.SCALE_ANNOUNCED, onScaleAnnounced);
      socket.off(SOCKET_EVENTS.TAP_VOLUME_CHANGED, onVolumeChanged);
    };
  }, []);

  async function handleSaveWifi(e: React.FormEvent) {
    e.preventDefault();
    await requestAction("Update Scale Wi-Fi", async (creds) => {
      const updated = await api.updateScaleWifiConfig(wifiForm, creds);
      setWifiConfig(updated);
      setWifiForm((f) => ({ ...f, password: "" }));
      setWifiSaved(true);
      setTimeout(() => setWifiSaved(false), 3000);
    });
  }

  async function handleTriggerOta(scale: Scale) {
    setOtaStatus((prev) => ({ ...prev, [scale.id]: "updating" }));
    try {
      await requestAction(`Update Scale Firmware (${scale.macAddress})`, async (creds) => {
        await api.triggerScaleOta(scale.id, creds);
      });
    } catch {
      setOtaStatus((prev) => ({ ...prev, [scale.id]: "error" }));
    }
  }

  async function handleTriggerAllOta() {
    await requestAction("Update All Scale Firmwares", async (creds) => {
      await api.triggerAllScalesOta(creds);
      const newStatus: Record<string, "updating"> = {};
      scales.forEach((s) => {
        newStatus[s.id] = "updating";
      });
      setOtaStatus(newStatus);
    });
  }

  async function handleDeleteScale(scale: Scale) {
    await requestAction(`Remove Scale (${scale.macAddress})`, async (creds) => {
      await api.deleteScale(scale.id, creds);
      setScales((prev) => prev.filter((s) => s.id !== scale.id));
    });
  }

  function startEditDensity(tap: Tap) {
    setEditingPhysicalTapId(tap.id);
    setFgValue(tap.finalGravity != null ? String(tap.finalGravity) : "");
    setTempValue(tap.temperatureC != null ? String(tap.temperatureC) : "");
    setEmptyKegValue(tap.tareWeightLbs != null ? String(tap.tareWeightLbs) : "");
  }

  // Blank clears a value: no gravity means "weigh it as water", and no
  // empty-keg weight means the tap's readings are skipped (see scaleTelemetryService.ts).
  function optionalNumber(value: string): number | null {
    const n = parseFloat(value);
    return value.trim() === "" || isNaN(n) ? null : n;
  }

  async function saveDensity(tap: Tap) {
    const fields = {
      finalGravity: optionalNumber(fgValue),
      temperatureC: optionalNumber(tempValue),
      tareWeightLbs: optionalNumber(emptyKegValue),
    };

    await requestAction(`Update keg settings for ${tap.beerName}`, async (creds) => {
      await api.updateTap(tap.id, fields, creds);
      setTaps((prev) => prev.map((t) => (t.id === tap.id ? { ...t, ...fields } : t)));
      setEditingPhysicalTapId(null);
    });
  }

  return (
    <>
      {privilegedModal}
      <AddScaleModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        taps={taps}
        scales={scales}
        wifiConfig={wifiConfig}
        onScaleAdded={loadData}
      />

      <div className="space-y-6">
        {/* Header & Actions */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold text-[var(--pos-text)]">Keg Scales & Inventory</h2>
            <p className="mt-1 text-sm text-[var(--pos-text-muted)]">
              Manage ESP32 load cell scales, zero-config provisioning, OTA firmware, and beer density calibration.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {scales.length > 0 && (
              <button
                type="button"
                onClick={handleTriggerAllOta}
                className="flex items-center gap-2 rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] px-3.5 py-2 text-sm font-medium text-[var(--pos-text)] hover:bg-[var(--pos-surface-hover)]"
              >
                <ArrowUpCircle size={16} className="text-[var(--pos-accent)]" />
                <span>Update All Firmware</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="flex items-center gap-2 rounded bg-[var(--pos-accent)] px-4 py-2 text-sm font-semibold text-[var(--pos-accent-text)]"
            >
              <Plus size={16} />
              <span>Add Scale</span>
            </button>
          </div>
        </div>

        {/* Staff Wi-Fi Configuration Section */}
        <div className="rounded-lg border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5">
          <div className="flex items-center gap-2 text-base font-semibold text-[var(--pos-text)]">
            <Wifi size={18} className="text-[var(--pos-accent)]" />
            <span>Staff / Scale Wi-Fi Credentials</span>
          </div>
          <p className="mt-1 text-xs text-[var(--pos-text-muted)]">
            Add Scale writes this network to each scale's board over USB. The saved password is never shown; leave it blank to keep it.
          </p>

          <form onSubmit={handleSaveWifi} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3 sm:items-end">
            <div>
              <label className="block text-xs font-medium text-[var(--pos-text)]">Staff Wi-Fi SSID</label>
              <input
                type="text"
                value={wifiForm.ssid}
                onChange={(e) => setWifiForm({ ...wifiForm, ssid: e.target.value })}
                className="mt-1 block w-full rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] px-3 py-1.5 text-sm text-[var(--pos-text)]"
                placeholder="Your staff Wi-Fi name"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--pos-text)]">Wi-Fi Password</label>
              <input
                type="password"
                value={wifiForm.password ?? ""}
                onChange={(e) => setWifiForm({ ...wifiForm, password: e.target.value })}
                className="mt-1 block w-full rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] px-3 py-1.5 text-sm text-[var(--pos-text)]"
                placeholder={wifiConfig.hasPassword ? "Saved (leave blank to keep)" : "Password"}
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="rounded bg-[var(--pos-accent)] px-4 py-1.5 text-sm font-semibold text-[var(--pos-accent-text)]"
              >
                Save Credentials
              </button>
              {wifiSaved && (
                <span className="flex items-center gap-1 text-xs text-emerald-400">
                  <CheckCircle2 size={14} /> Saved
                </span>
              )}
            </div>
          </form>
        </div>

        {/* Scales Table */}
        <div className="overflow-hidden rounded-lg border border-[var(--pos-surface-border)] bg-[var(--pos-surface)]">
          <div className="px-5 py-4 border-b border-[var(--pos-surface-border)] flex items-center justify-between">
            <h3 className="font-semibold text-[var(--pos-text)]">Configured Scales ({scales.length})</h3>
            <button
              type="button"
              onClick={loadData}
              className="text-xs text-[var(--pos-text-muted)] hover:text-[var(--pos-text)] flex items-center gap-1"
            >
              <RefreshCw size={12} /> Refresh
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-center text-sm text-[var(--pos-text-muted)]">Loading scale devices...</div>
          ) : scales.length === 0 ? (
            <div className="p-8 text-center text-[var(--pos-text-muted)]">
              <ScaleIcon size={40} className="mx-auto mb-2 opacity-40" />
              <p className="font-medium text-[var(--pos-text)]">No scales configured yet</p>
              <p className="mt-1 text-xs">
                Click <strong>"Add Scale"</strong> to set up a scale's board over USB.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm text-[var(--pos-text)]">
                <thead className="border-b border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] text-xs uppercase text-[var(--pos-text-muted)]">
                  <tr>
                    <th className="px-4 py-3">Tap</th>
                    <th className="px-4 py-3">Hardware / MAC</th>
                    <th className="px-4 py-3">Wi-Fi & IP</th>
                    <th className="px-4 py-3">Firmware</th>
                    <th className="px-4 py-3">Empty keg / FG / Temp</th>
                    <th className="px-4 py-3">Current Weight & Volume</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--pos-surface-border)]">
                  {scales.map((scale) => {
                    const tap = taps.find((t) => t.tapNumber === scale.tapNumber);
                    const isOnline =
                      scale.lastSeenAt && now - new Date(scale.lastSeenAt).getTime() < ONLINE_WITHIN_MS;
                    const otaState = otaStatus[scale.id] ?? "idle";

                    return (
                      <tr key={scale.id} className="hover:bg-[var(--pos-surface-card)]/50">
                        {/* Tap */}
                        <td className="px-4 py-3">
                          {tap ? (
                            <div>
                              <div className="font-bold">Tap #{tap.tapNumber}</div>
                              <div className="text-xs text-[var(--pos-text-muted)]">{tap.beerName}</div>
                            </div>
                          ) : (
                            <span className="text-xs text-amber-400">Unpaired</span>
                          )}
                        </td>

                        {/* Hardware & MAC */}
                        <td className="px-4 py-3">
                          <div className="font-mono text-xs">{scale.macAddress}</div>
                          <div className="text-xs text-[var(--pos-text-muted)]">{scale.hardwareSpec ?? "ESP32"}</div>
                        </td>

                        {/* Wi-Fi & IP */}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 rounded-full ${isOnline ? "bg-emerald-400" : "bg-zinc-500"}`}
                              title={isOnline ? "Online (recent heartbeat)" : "Offline / Inactive"}
                            />
                            <span className="font-mono text-xs">{scale.ipAddress ?? "—"}</span>
                          </div>
                          {scale.rssi && (
                            <div className="text-[11px] text-[var(--pos-text-muted)]">Signal: {scale.rssi} dBm</div>
                          )}
                        </td>

                        {/* Firmware & OTA */}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono">v{scale.firmwareVersion}</span>
                            <button
                              type="button"
                              disabled={otaState === "updating"}
                              onClick={() => handleTriggerOta(scale)}
                              className="inline-flex items-center gap-1 rounded bg-[var(--pos-surface-card)] border border-[var(--pos-surface-border)] px-2 py-0.5 text-xs text-[var(--pos-text-muted)] hover:text-[var(--pos-text)] disabled:opacity-50"
                              title="Push firmware update over Wi-Fi"
                            >
                              {otaState === "updating" ? (
                                <RefreshCw size={11} className="animate-spin text-[var(--pos-accent)]" />
                              ) : (
                                <ArrowUpCircle size={11} className="text-[var(--pos-accent)]" />
                              )}
                              <span>{otaState === "updating" ? "Updating..." : "OTA"}</span>
                            </button>
                          </div>
                        </td>

                        {/* Density (FG & Temp) */}
                        <td className="px-4 py-3">
                          {tap ? (
                            editingPhysicalTapId === tap.id ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="0.1"
                                  aria-label="Empty keg weight (lbs)"
                                  placeholder="lbs"
                                  value={emptyKegValue}
                                  onChange={(e) => setEmptyKegValue(e.target.value)}
                                  className="w-16 rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] px-1.5 py-0.5 text-xs"
                                  title="Empty keg weight in pounds (weigh one, or about 30 for a half barrel, 16 for a sixtel)"
                                />
                                <input
                                  type="number"
                                  step="0.001"
                                  aria-label="Final gravity"
                                  placeholder="FG"
                                  value={fgValue}
                                  onChange={(e) => setFgValue(e.target.value)}
                                  className="w-16 rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] px-1.5 py-0.5 text-xs"
                                  title="Final Gravity (e.g. 1.025)"
                                />
                                <input
                                  type="number"
                                  step="0.5"
                                  aria-label="Temperature (°C)"
                                  placeholder="°C"
                                  value={tempValue}
                                  onChange={(e) => setTempValue(e.target.value)}
                                  className="w-12 rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] px-1.5 py-0.5 text-xs"
                                  title="Temperature °C (e.g. 2.0)"
                                />
                                <button
                                  type="button"
                                  onClick={() => saveDensity(tap)}
                                  className="text-xs text-[var(--pos-accent)] font-semibold"
                                >
                                  Save
                                </button>
                              </div>
                            ) : (
                              <div
                                onClick={() => startEditDensity(tap)}
                                className="cursor-pointer group flex items-center gap-1 text-xs"
                                title="Click to set the empty keg weight, final gravity and temperature"
                                data-testid={`scale-keg-settings-${tap.tapNumber}`}
                              >
                                <span>
                                  {tap.tareWeightLbs != null ? (
                                    <strong>{tap.tareWeightLbs} lbs</strong>
                                  ) : (
                                    <span className="text-amber-400">Set empty keg weight</span>
                                  )}
                                  {" · "}FG {tap.finalGravity ?? "not set"}
                                  {tap.temperatureC != null ? ` @ ${tap.temperatureC}°C` : ""}
                                </span>
                                <Sliders size={12} className="opacity-0 group-hover:opacity-100 text-[var(--pos-accent)]" />
                              </div>
                            )
                          ) : (
                            <span className="text-xs text-[var(--pos-text-muted)]">—</span>
                          )}
                        </td>

                        {/* Weight & Volume */}
                        <td className="px-4 py-3">
                          {scale.lastWeightLbs !== null ? (
                            <div>
                              <div className="font-semibold text-xs">{scale.lastWeightLbs.toFixed(1)} lbs gross</div>
                              {tap && (
                                <div className="text-[11px] text-[var(--pos-text-muted)]">
                                  {tap.remainingOz.toFixed(0)} fl oz ({(tap.remainingOz / 16).toFixed(1)} pts)
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-[var(--pos-text-muted)]">Awaiting reading</span>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteScale(scale)}
                            className="text-[var(--pos-text-muted)] hover:text-red-400 p-1"
                            title="Remove Scale"
                          >
                            <Trash2 size={16} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
