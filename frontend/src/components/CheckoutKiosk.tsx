// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from "react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { getTerminalSettings } from "../lib/terminalSettings";

type Step = "TIP" | "SIGNATURE" | "PROCESSING" | "RESULT";
type Outcome = { kind: "paid"; amount: number } | { kind: "canceled" } | { kind: "failed"; message: string };

/**
 * Full-screen customer-facing flow after staff taps Charge on a
 * kiosk-eligible card tab (see ActiveBillSidebar.tsx/TableTabView.tsx's
 * handleCharge) — staff has already preauthed for chargeableTotal
 * before this ever opens. Tip select -> signature -> capture, or
 * Cancel from either step leaves the preauth uncaptured. Either way
 * ends on a status screen gated by this terminal's local PIN (see
 * terminalSettings.ts) before staff gets the register back — mounted
 * once at the app root (BartenderApp.tsx/TableServiceApp.tsx),
 * reading kioskCheckout from the store directly rather than via props,
 * same as every other top-level overlay in this app.
 */
export function CheckoutKiosk() {
  const kioskCheckout = useStore((s) => s.kioskCheckout);
  const closeKioskCheckout = useStore((s) => s.closeKioskCheckout);
  const updateTab = useStore((s) => s.updateTab);
  const featureFlags = useStore((s) => s.featureFlags);

  const [step, setStep] = useState<Step>("TIP");
  const [customTip, setCustomTip] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const [pendingTipAmount, setPendingTipAmount] = useState(0);

  if (!kioskCheckout) return null;
  const { tabId, chargeableTotal, subtotal } = kioskCheckout;

  function resetForNextCustomer() {
    setStep("TIP");
    setCustomTip("");
    setOutcome(null);
    setPin("");
    setPinError(false);
    setHasInk(false);
  }

  function handleCancel() {
    setOutcome({ kind: "canceled" });
    setStep("RESULT");
  }

  function handleTipChosen(tipAmount: number) {
    setPendingTipAmount(tipAmount);
    setStep("SIGNATURE");
  }

  function getCanvasPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    drawingRef.current = true;
    setHasInk(true);
    const { x, y } = getCanvasPoint(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = getCanvasPoint(e);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#111";
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function handlePointerUp() {
    drawingRef.current = false;
  }

  function handleClearSignature() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  }

  async function handleConfirmSignature() {
    // Read the canvas BEFORE switching steps — the PROCESSING/RESULT
    // steps don't render the <canvas> at all, so canvasRef.current goes
    // stale (null) the moment this component re-renders past this step.
    const dataUrl = canvasRef.current?.toDataURL("image/png") ?? "";
    const base64 = dataUrl.split(",")[1];
    setStep("PROCESSING");
    try {
      const { tab: paidTab } = await api.checkoutTab(tabId, pendingTipAmount);
      updateTab(paidTab);
      if (base64) {
        await api.submitSignature(tabId, base64).catch(() => {
          // Best-effort — the charge already succeeded; a failed signature
          // upload shouldn't strand the customer on an error screen for
          // money that's already been captured.
        });
      }
      setOutcome({ kind: "paid", amount: chargeableTotal + pendingTipAmount });
    } catch (err) {
      setOutcome({ kind: "failed", message: err instanceof Error ? err.message : "Charge failed." });
    } finally {
      setStep("RESULT");
    }
  }

  function handlePinDigit(digit: string) {
    setPinError(false);
    const next = (pin + digit).slice(0, 8);
    setPin(next);
    const stored = getTerminalSettings()?.pin;
    if (stored && next === stored) {
      closeKioskCheckout();
      resetForNextCustomer();
    } else if (stored && next.length >= stored.length) {
      setPinError(true);
      setPin("");
    }
  }

  const tiers = [
    { label: "Low", percent: featureFlags?.tipTierLowPercent ?? 18 },
    { label: "Medium", percent: featureFlags?.tipTierMediumPercent ?? 20 },
    { label: "High", percent: featureFlags?.tipTierHighPercent ?? 25 },
  ];

  return (
    <div role="dialog" aria-modal="true" aria-label="Checkout" className="fixed inset-0 z-50 flex flex-col bg-[var(--pos-bg)] text-[var(--pos-text)]">
      {step !== "PROCESSING" && step !== "RESULT" && (
        <button
          type="button"
          data-testid="kiosk-cancel"
          aria-label="Cancel"
          onClick={handleCancel}
          className="absolute right-4 top-4 rounded-full border border-[var(--pos-surface-border)] px-3 py-1 text-xs text-[var(--pos-text-muted)]"
        >
          Cancel
        </button>
      )}

      {step === "TIP" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 p-6">
          <p className="text-lg text-[var(--pos-text-muted)]">Total</p>
          <p className="text-5xl font-bold" data-testid="kiosk-total">
            ${chargeableTotal.toFixed(2)}
          </p>
          <div className="grid w-full max-w-md grid-cols-1 gap-3">
            {tiers.map(({ label, percent }) => {
              // Suggested against the pre-tax subtotal, not chargeableTotal
              // (subtotal+tax) — the industry-standard convention
              // (Toast/Square/Clover), avoiding "tipping on tax."
              const amount = Math.round(subtotal * (percent / 100) * 100) / 100;
              return (
                <button
                  key={label}
                  type="button"
                  data-testid={`kiosk-tip-${label.toLowerCase()}`}
                  onClick={() => handleTipChosen(amount)}
                  className="rounded-[var(--pos-radius)] bg-[var(--pos-accent)] py-4 text-lg font-bold text-[var(--pos-accent-contrast)]"
                >
                  {label} — {percent}% (${amount.toFixed(2)})
                </button>
              );
            })}
            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                step={0.5}
                placeholder="Other amount"
                data-testid="kiosk-tip-other-input"
                value={customTip}
                onChange={(e) => setCustomTip(e.target.value)}
                className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)]
                  px-3 py-3 text-center text-lg text-[var(--pos-text)]"
              />
              <button
                type="button"
                data-testid="kiosk-tip-other-continue"
                disabled={customTip === "" || !Number.isFinite(Number(customTip)) || Number(customTip) < 0}
                onClick={() => handleTipChosen(Math.round(Number(customTip) * 100) / 100)}
                className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-4 py-3 text-sm font-semibold
                  text-[var(--pos-text)] disabled:opacity-40"
              >
                Continue
              </button>
            </div>
            <button
              type="button"
              data-testid="kiosk-tip-none"
              onClick={() => handleTipChosen(0)}
              className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-3 text-sm font-semibold text-[var(--pos-text-muted)]"
            >
              No Tip
            </button>
          </div>
        </div>
      )}

      {step === "SIGNATURE" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
          <p className="text-lg text-[var(--pos-text-muted)]">Please sign to confirm ${(chargeableTotal + pendingTipAmount).toFixed(2)}</p>
          <canvas
            ref={canvasRef}
            data-testid="kiosk-signature-canvas"
            width={480}
            height={200}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            className="touch-none rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-white"
          />
          <div className="flex w-full max-w-md gap-2">
            <button
              type="button"
              data-testid="kiosk-signature-clear"
              onClick={handleClearSignature}
              className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-3 text-sm font-semibold text-[var(--pos-text-muted)]"
            >
              Clear
            </button>
            <button
              type="button"
              data-testid="kiosk-signature-confirm"
              disabled={!hasInk}
              onClick={handleConfirmSignature}
              className="flex-[2] rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-3 text-lg font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40"
            >
              Confirm
            </button>
          </div>
        </div>
      )}

      {step === "PROCESSING" && (
        <div className="flex flex-1 items-center justify-center">
          <p className="text-xl text-[var(--pos-text-muted)]">Processing...</p>
        </div>
      )}

      {step === "RESULT" && outcome && (
        <div className="flex flex-1 flex-col items-center justify-center gap-8 p-6">
          <div className="text-center" data-testid="kiosk-result-message">
            {outcome.kind === "paid" && (
              <>
                <p className="text-3xl font-bold">Thank you!</p>
                <p className="mt-2 text-lg text-[var(--pos-text-muted)]">${outcome.amount.toFixed(2)} charged.</p>
              </>
            )}
            {outcome.kind === "canceled" && <p className="text-3xl font-bold">Canceled</p>}
            {outcome.kind === "failed" && (
              <>
                <p className="text-3xl font-bold text-[var(--pos-danger)]">Payment failed</p>
                <p className="mt-2 text-lg text-[var(--pos-text-muted)]">{outcome.message}</p>
              </>
            )}
          </div>

          <div className="w-full max-w-xs">
            <p className="mb-2 text-center text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">
              Staff: enter PIN to return
            </p>
            {pinError && (
              <p role="alert" className="mb-2 text-center text-sm text-[var(--pos-danger)]">
                Incorrect PIN.
              </p>
            )}
            <p className="mb-3 text-center text-2xl tracking-[0.5em]" data-testid="kiosk-pin-display">
              {"•".repeat(pin.length)}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map((digit) => (
                <button
                  key={digit}
                  type="button"
                  data-testid={`kiosk-pin-${digit}`}
                  onClick={() => handlePinDigit(digit)}
                  className="rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] py-4 text-lg font-semibold text-[var(--pos-text)]"
                >
                  {digit}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
