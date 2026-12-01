// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState, useEffect } from "react";
import { X, Usb, Wifi, CheckCircle2, AlertCircle, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { getSocket, SOCKET_EVENTS } from "../lib/socket";
import type { Tap, Scale, ScaleWifiSummary } from "../types";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";

interface AddScaleModalProps {
  isOpen: boolean;
  onClose: () => void;
  taps: Tap[];
  scales: Scale[];
  wifiConfig: ScaleWifiSummary;
  onScaleAdded: () => void;
}

export function AddScaleModal({
  isOpen,
  onClose,
  taps,
  scales,
  wifiConfig,
  onScaleAdded,
}: AddScaleModalProps) {
  const { requestAction, modal: privilegedModal } = usePrivilegedAction();

  const [selectedTap, setSelectedTap] = useState<number>(() => {
    const pairedTaps = new Set(scales.map((s) => s.tapNumber).filter((n): n is number => n !== null));
    const firstUnpaired = taps.find((t) => !pairedTaps.has(t.tapNumber));
    return firstUnpaired ? firstUnpaired.tapNumber : taps[0]?.tapNumber ?? 1;
  });

  const [status, setStatus] = useState<"idle" | "connecting" | "configuring" | "registering" | "waiting_wifi" | "success" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [detectedScale, setDetectedScale] = useState<{ mac: string; chip: string; version: string } | null>(null);
  const [manualMac, setManualMac] = useState("");

  // Browsers only offer Web Serial on HTTPS (or localhost) pages, in Chrome and Edge.
  const isWebSerialSupported = typeof navigator !== "undefined" && "serial" in navigator;
  const wifiSaved = Boolean(wifiConfig.ssid);

  // Listen for socket announcement that the scale came online
  useEffect(() => {
    if (!isOpen) return;
    const socket = getSocket();

    function onScaleAnnounced(scale: Scale) {
      if (detectedScale && scale.macAddress.toUpperCase() === detectedScale.mac.toUpperCase()) {
        setStatus("success");
        onScaleAdded();
      }
    }

    socket.on(SOCKET_EVENTS.SCALE_ANNOUNCED, onScaleAnnounced);
    return () => {
      socket.off(SOCKET_EVENTS.SCALE_ANNOUNCED, onScaleAnnounced);
    };
  }, [isOpen, detectedScale, onScaleAdded]);

  if (!isOpen) return null;

  async function handleSetUpOverUsb() {
    setErrorMessage(null);
    setStatus("connecting");

    try {
      // Step 1: Request Serial Port from browser
      const nav = navigator as unknown as {
        serial: {
          requestPort: () => Promise<{
            open: (options: { baudRate: number }) => Promise<void>;
            close: () => Promise<void>;
            readable: ReadableStream<Uint8Array>;
            writable: WritableStream<Uint8Array>;
          }>;
        };
      };

      const port = await nav.serial.requestPort();
      await port.open({ baudRate: 115200 });

      // Step 2: Communication setup
      const textDecoder = new TextDecoderStream();
      port.readable.pipeTo(textDecoder.writable as unknown as WritableStream<Uint8Array>);
      const reader = textDecoder.readable.getReader();

      const textEncoder = new TextEncoderStream();
      textEncoder.readable.pipeTo(port.writable);
      const writer = textEncoder.writable.getWriter();

      // Send CMD:INFO to query chip
      await writer.write("CMD:INFO\n");

      let receivedMac = "";
      let receivedChip = "ESP32-WROOM";
      let receivedVersion = "1.0.0";
      let lineBuffer = "";

      const readTimeout = setTimeout(() => {
        reader.cancel();
      }, 5000);

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          lineBuffer += value;
          const lines = lineBuffer.split("\n");
          lineBuffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith("FREEBEER_SCALE:")) {
              const payload = trimmed.substring(15);
              try {
                const info = JSON.parse(payload);
                receivedMac = info.mac;
                receivedChip = info.chip ?? receivedChip;
                receivedVersion = info.version ?? receivedVersion;
                break;
              } catch {
                // Keep reading
              }
            }
          }
          if (receivedMac) break;
        }
      } finally {
        clearTimeout(readTimeout);
      }

      if (!receivedMac) {
        // Fallback: If firmware didn't reply to CMD:INFO yet, generate or query user
        throw new Error("Could not detect scale handshake. Ensure the board is plugged in and running Freebeer firmware.");
      }

      setDetectedScale({ mac: receivedMac, chip: receivedChip, version: receivedVersion });
      setStatus("configuring");

      // Step 3: behind the manager login, fetch the Wi-Fi password (the
      // screen never holds it), write it and the tap to the board, which
      // saves them and restarts, then register the scale.
      try {
        await requestAction("Set up keg scale", async (creds) => {
          const wifi = await api.getScaleWifiCredentials(creds);
          const configJson = JSON.stringify({ ssid: wifi.ssid, pass: wifi.password, tap: selectedTap, host: "taproom.local" });
          await writer.write(`CMD:CONFIG ${configJson}\n`);
          setStatus("registering");
          await api.createScale(
            { macAddress: receivedMac, hardwareSpec: receivedChip, firmwareVersion: receivedVersion, tapNumber: selectedTap },
            creds
          );
        });
      } finally {
        writer.releaseLock();
        reader.releaseLock();
        await port.close();
      }

      setStatus("waiting_wifi");
      onScaleAdded();

      // Give 10 seconds timeout for wifi announce before marking success anyway
      setTimeout(() => {
        setStatus((s) => (s === "waiting_wifi" ? "success" : s));
      }, 10000);
    } catch (err) {
      console.error(err);
      setStatus("error");
      setErrorMessage((err as Error).message || "Couldn't set up the scale over USB.");
    }
  }

  async function handleManualAdd() {
    if (!manualMac.trim()) {
      setErrorMessage("Please enter a valid MAC address.");
      return;
    }
    setErrorMessage(null);
    setStatus("registering");

    try {
      await requestAction("Register Keg Scale", async (creds) => {
        await api.createScale(
          {
            macAddress: manualMac.trim().toUpperCase(),
            hardwareSpec: "ESP32-WROOM-32",
            firmwareVersion: "1.0.0",
            tapNumber: selectedTap,
          },
          creds
        );
      });
      setStatus("success");
      onScaleAdded();
    } catch (err) {
      setStatus("error");
      setErrorMessage((err as Error).message);
    }
  }

  return (
    <>
      {privilegedModal}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Keg Scale"
        className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
        onClick={onClose}
      >
        <div
          className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-6"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between border-b border-[var(--pos-surface-border)] pb-3">
            <div className="flex items-center gap-2">
              <Usb className="text-[var(--pos-accent)]" size={22} />
              <h2 className="text-lg font-bold text-[var(--pos-text)]">Add Keg Scale</h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="text-[var(--pos-text-muted)] hover:text-[var(--pos-text)]">
              <X size={20} />
            </button>
          </div>

          {errorMessage && (
            <div className="mb-4 flex items-center gap-2 rounded bg-red-950/40 border border-red-500/40 p-3 text-sm text-red-200">
              <AlertCircle size={18} className="shrink-0 text-red-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          {status === "success" ? (
            <div className="py-6 text-center">
              <CheckCircle2 size={48} className="mx-auto mb-3 text-emerald-400" />
              <h3 className="text-xl font-bold text-[var(--pos-text)]">Scale Configured Successfully!</h3>
              <p className="mt-2 text-sm text-[var(--pos-text-muted)]">
                {detectedScale?.mac ? `Scale (${detectedScale.mac})` : "Scale"} is now assigned to Tap #{selectedTap} and reporting gross keg weight.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-6 rounded bg-[var(--pos-accent)] px-6 py-2.5 font-semibold text-[var(--pos-accent-text)]"
              >
                Done
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-[var(--pos-text)]">Assign to Tap</label>
                <select
                  value={selectedTap}
                  onChange={(e) => setSelectedTap(Number(e.target.value))}
                  className="mt-1 block w-full rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] px-3 py-2 text-[var(--pos-text)]"
                >
                  {taps.map((t) => (
                    <option key={t.id} value={t.tapNumber}>
                      Tap #{t.tapNumber}: {t.beerName} ({t.style})
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-[var(--pos-text-muted)]">
                  The scale will measure this keg's weight and publish live volume updates.
                </p>
              </div>

              <div className="rounded-lg border border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-[var(--pos-text)]">
                  <Wifi size={16} className="text-[var(--pos-accent)]" />
                  <span>Wi-Fi the scale will join</span>
                </div>
                {wifiSaved ? (
                  <div className="mt-2 flex gap-4 text-xs text-[var(--pos-text-muted)]">
                    <div>
                      <span className="font-medium text-[var(--pos-text)]">Network:</span> {wifiConfig.ssid}
                    </div>
                    <div>
                      <span className="font-medium text-[var(--pos-text)]">Password:</span> {wifiConfig.hasPassword ? "saved" : "none"}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-amber-400" data-testid="add-scale-no-wifi">
                    Save the staff Wi-Fi network on the Keg Scales screen first.
                  </p>
                )}
              </div>

              {isWebSerialSupported ? (
                <div className="rounded-lg border border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] p-5 text-center">
                  <Usb size={36} className="mx-auto mb-2 text-[var(--pos-accent)]" />
                  <h4 className="font-semibold text-[var(--pos-text)]">Plug the scale's board into this computer</h4>
                  <p className="mt-1 text-xs text-[var(--pos-text-muted)]">
                    The board needs the freebeer scale firmware on it already (flashed once from the Arduino IDE). This writes the
                    Wi-Fi and tap to it and registers it; there's nothing to type.
                  </p>

                  <button
                    type="button"
                    disabled={!wifiSaved || (status !== "idle" && status !== "error")}
                    onClick={handleSetUpOverUsb}
                    className="mt-4 inline-flex items-center gap-2 rounded bg-[var(--pos-accent)] px-5 py-2.5 font-semibold text-[var(--pos-accent-text)] disabled:opacity-50"
                  >
                    {status === "connecting" && <RefreshCw size={16} className="animate-spin" />}
                    {status === "configuring" && <RefreshCw size={16} className="animate-spin" />}
                    {status === "registering" && <RefreshCw size={16} className="animate-spin" />}
                    {status === "waiting_wifi" && <Wifi size={16} className="animate-pulse" />}
                    {status === "idle" || status === "error"
                      ? "Set up over USB"
                      : status === "connecting"
                        ? "Connecting to USB Port..."
                        : status === "configuring"
                          ? "Writing Wi-Fi and tap..."
                          : status === "registering"
                            ? "Registering Hardware..."
                            : "Waiting for Wi-Fi Boot..."}
                  </button>
                </div>
              ) : (
                <div className="space-y-3 rounded-lg border border-[var(--pos-surface-border)] bg-[var(--pos-surface-card)] p-4">
                  <div className="text-xs text-[var(--pos-text-muted)]">
                    <p className="font-medium text-[var(--pos-text)]">USB setup isn't available here.</p>
                    <p className="mt-1">
                      It needs Chrome or Edge, on the taproom's https:// address (browsers only allow USB access over HTTPS). Or set the
                      board's Wi-Fi and tap from the Arduino IDE and enter its MAC address here:
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--pos-text)]">Scale MAC Address</label>
                    <input
                      type="text"
                      placeholder="AA:BB:CC:DD:EE:FF"
                      value={manualMac}
                      onChange={(e) => setManualMac(e.target.value)}
                      className="mt-1 block w-full rounded border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] px-3 py-1.5 text-sm text-[var(--pos-text)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleManualAdd}
                    className="w-full rounded bg-[var(--pos-accent)] px-4 py-2 text-sm font-semibold text-[var(--pos-accent-text)]"
                  >
                    Register Scale
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
