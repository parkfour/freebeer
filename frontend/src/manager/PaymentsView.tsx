// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { usePrivilegedAction, type StaffCredentials } from "../components/PrivilegedActionModal";
import { api } from "../lib/api";
import type { PaymentSettings, PaymentSettingsInput, SquareSetup, StripeReader } from "../types";

const PAYMENTS_GUIDE = "https://github.com/parkfour/freebeer/blob/master/docs/payments.md";

const inputClass =
  "mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]";
const buttonClass =
  "rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2 text-sm font-semibold text-[var(--pos-text)] disabled:opacity-40";
const primaryClass =
  "rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-4 py-2 text-sm font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40";
const stepClass = "mb-4 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-4";

type Processor = "MOCK" | "STRIPE" | "SQUARE";

function describeProcessor(s: PaymentSettings): string {
  if (s.provider === "STRIPE_TERMINAL") return `Stripe${s.stripe.mode === "test" ? " (test mode: no real money)" : ""}`;
  if (s.provider === "SQUARE_TERMINAL") return `Square${s.square.environment === "sandbox" ? " (sandbox: no real money)" : ""}`;
  return "Practice mode: cards aren't really charged";
}

/**
 * Manager Settings -> Card Payments: connect Stripe or Square in place of
 * practice mode. Keys go to the server and never come back; saving switches
 * checkout over immediately. docs/payments.md is the click-by-click guide to
 * getting each key.
 */
export function PaymentsView() {
  const { requestAction, modal } = usePrivilegedAction();
  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [processor, setProcessor] = useState<Processor>("MOCK");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [secretKey, setSecretKey] = useState("");
  const [publishableKey, setPublishableKey] = useState("");
  const [readers, setReaders] = useState<StripeReader[] | null>(null);

  const [accessToken, setAccessToken] = useState("");
  const [environment, setEnvironment] = useState<"production" | "sandbox">("production");
  const [square, setSquare] = useState<SquareSetup | null>(null);
  const [locationId, setLocationId] = useState("");
  const [pairingCode, setPairingCode] = useState<string | null>(null);

  function show(s: PaymentSettings) {
    setSettings(s);
    setEnvironment(s.square.environment === "sandbox" ? "sandbox" : "production");
    setPublishableKey(s.stripe.publishableKey ?? "");
    setLocationId((current) => current || s.square.locationId || "");
  }

  useEffect(() => {
    api
      .getPaymentSettings()
      .then((s) => {
        show(s);
        setProcessor(s.provider === "STRIPE_TERMINAL" ? "STRIPE" : s.provider === "SQUARE_TERMINAL" ? "SQUARE" : "MOCK");
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn't load payment settings."));
  }, []);

  /** Runs one privileged step (each asks for the owner's password), showing any error inline. */
  async function step(label: string, action: (creds: StaffCredentials) => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await requestAction(label, action);
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const save = (label: string, input: PaymentSettingsInput, after?: () => void) =>
    step(label, async (creds) => {
      show(await api.updatePaymentSettings(input, creds));
      after?.();
    });

  if (!settings) {
    return (
      <div>
        <h2 className="mb-5 text-lg font-bold text-[var(--pos-text)]">Card Payments</h2>
        {error && (
          <p role="alert" className="text-sm text-[var(--pos-danger)]">
            {error}
          </p>
        )}
      </div>
    );
  }

  const notHttps = window.location.protocol !== "https:";

  return (
    <div className="max-w-2xl">
      {modal}
      <h2 className="mb-2 text-lg font-bold text-[var(--pos-text)]">Card Payments</h2>
      <p className="mb-4 text-sm text-[var(--pos-text-muted)]">
        Connect the card processor that pays card sales into your bank account. Getting each key, step by step:{" "}
        <a href={PAYMENTS_GUIDE} target="_blank" rel="noreferrer" className="font-semibold text-[var(--pos-accent)] underline">
          the payments guide
        </a>
        .
      </p>

      {import.meta.env.VITE_DEMO_MODE === "true" && (
        <p data-testid="payments-demo-note" className="mb-4 text-sm font-semibold text-[var(--pos-accent)]">
          This is the public demo: card payments stay in practice mode, so connecting Stripe or Square is switched off here.
        </p>
      )}

      <div data-testid="payments-status" className={stepClass}>
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">Taking cards with</p>
        <p className="text-base font-bold text-[var(--pos-text)]">{describeProcessor(settings)}</p>
        {settings.source === "env" && settings.provider !== "MOCK" && (
          <p className="mt-1 text-xs text-[var(--pos-text-muted)]">Set in .env.prod. Saving anything here replaces those settings.</p>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-4 text-sm text-[var(--pos-danger)]">
          {error}
        </p>
      )}

      <div className="mb-4 grid grid-cols-3 gap-2" role="tablist">
        {(
          [
            ["MOCK", "Practice mode"],
            ["STRIPE", "Stripe"],
            ["SQUARE", "Square"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={processor === key}
            data-testid={`payments-processor-${key.toLowerCase()}`}
            onClick={() => setProcessor(key)}
            className={`rounded-[var(--pos-radius-control)] border px-3 py-2 text-sm font-semibold ${
              processor === key
                ? "border-[var(--pos-accent)] bg-[var(--pos-accent)] text-[var(--pos-accent-contrast)]"
                : "border-[var(--pos-surface-border)] text-[var(--pos-text)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {processor === "MOCK" && (
        <div className={stepClass}>
          <p className="mb-3 text-sm text-[var(--pos-text)]">
            Every card payment is approved without charging anything. Good for training; switch to Stripe or Square before you open.
          </p>
          <button
            type="button"
            data-testid="payments-use-practice"
            disabled={busy || settings.provider === "MOCK"}
            onClick={() => save("Switch card payments to practice mode", { provider: "MOCK", guestProvider: "MOCK" })}
            className={primaryClass}
          >
            {settings.provider === "MOCK" ? "In practice mode" : "Switch to practice mode"}
          </button>
        </div>
      )}

      {processor === "STRIPE" && (
        <>
          <div className={stepClass}>
            <p className="mb-1 text-sm font-semibold text-[var(--pos-text)]">1. Your Stripe secret key</p>
            <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
              Stripe Dashboard → Developers → API keys → Secret key. Starts with sk_live_ (or sk_test_ to try it out).
              {settings.stripe.secretKeySet && ` Saved: ${settings.stripe.secretKeyHint} (${settings.stripe.mode} mode).`}
            </p>
            <input
              type="password"
              autoComplete="off"
              data-testid="payments-stripe-secret"
              aria-label="Stripe secret key"
              placeholder={settings.stripe.secretKeySet ? "Paste a new key to replace the saved one" : "sk_live_…"}
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              className={inputClass}
            />
            <button
              type="button"
              data-testid="payments-stripe-save-secret"
              disabled={busy || !secretKey.trim()}
              onClick={() => save("Save Stripe secret key", { stripeSecretKey: secretKey.trim() }, () => setSecretKey(""))}
              className={`${buttonClass} mt-2`}
            >
              Save key
            </button>
          </div>

          <div className={stepClass}>
            <p className="mb-1 text-sm font-semibold text-[var(--pos-text)]">2. Your card reader</p>
            <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
              Register the reader to your Stripe account first (the guide shows how), then find it here.
            </p>
            <button
              type="button"
              data-testid="payments-stripe-find-readers"
              disabled={busy || !settings.stripe.secretKeySet}
              onClick={() => step("Look up your Stripe card readers", async (creds) => setReaders(await api.listStripeReaders(creds)))}
              className={buttonClass}
            >
              Find my readers
            </button>
            {readers && readers.length === 0 && <p className="mt-2 text-sm text-[var(--pos-text-muted)]">No readers on this Stripe account yet.</p>}
            {readers?.map((r) => (
              <div key={r.id} data-testid={`payments-stripe-reader-${r.id}`} className="mt-2 flex items-center justify-between gap-2 text-sm">
                <span className="text-[var(--pos-text)]">
                  {r.label ?? r.id}{" "}
                  <span className="text-xs text-[var(--pos-text-muted)]">
                    {r.deviceType} · {r.status ?? "status unknown"}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy || settings.stripe.readerId === r.id}
                  onClick={() => save("Use this card reader", { stripeReaderId: r.id })}
                  className={buttonClass}
                >
                  {settings.stripe.readerId === r.id ? "Chosen" : "Use this reader"}
                </button>
              </div>
            ))}
            {settings.stripe.readerId && !readers && (
              <p className="mt-2 text-xs text-[var(--pos-text-muted)]">Chosen reader: {settings.stripe.readerId}</p>
            )}
          </div>

          <div className={stepClass}>
            <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">3. Start taking cards</p>
            <button
              type="button"
              data-testid="payments-use-stripe"
              disabled={busy || settings.provider === "STRIPE_TERMINAL" || !settings.stripe.secretKeySet || !settings.stripe.readerId}
              onClick={() => save("Take card payments with Stripe", { provider: "STRIPE_TERMINAL" })}
              className={primaryClass}
            >
              {settings.provider === "STRIPE_TERMINAL" ? "Taking cards with Stripe" : "Take cards with Stripe"}
            </button>
          </div>

          <div className={stepClass}>
            <p className="mb-1 text-sm font-semibold text-[var(--pos-text)]">Optional: guests pay from their phones</p>
            <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
              Needs your publishable key (same Dashboard page, starts with pk_) and HTTPS.
              {notHttps && " This page isn't on HTTPS yet, so guests' phones can't pay by card until it is."}
            </p>
            <input
              type="text"
              data-testid="payments-stripe-publishable"
              aria-label="Stripe publishable key"
              placeholder="pk_live_…"
              value={publishableKey}
              onChange={(e) => setPublishableKey(e.target.value)}
              className={inputClass}
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                data-testid="payments-guest-on"
                disabled={busy || !publishableKey.trim()}
                onClick={() => save("Let guests pay from their phones", { stripePublishableKey: publishableKey.trim(), guestProvider: "STRIPE" })}
                className={buttonClass}
              >
                {settings.guestProvider === "STRIPE" ? "Save key" : "Turn on"}
              </button>
              {settings.guestProvider === "STRIPE" && (
                <button
                  type="button"
                  data-testid="payments-guest-off"
                  disabled={busy}
                  onClick={() => save("Stop guests paying from their phones", { guestProvider: "MOCK" })}
                  className={buttonClass}
                >
                  Turn off
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {processor === "SQUARE" && (
        <>
          <div className={stepClass}>
            <p className="mb-1 text-sm font-semibold text-[var(--pos-text)]">1. Your Square access token</p>
            <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
              Square Developer Console → your application → Credentials → Production access token.
              {settings.square.accessTokenSet && ` Saved: ${settings.square.accessTokenHint} (${settings.square.environment}).`}
            </p>
            <input
              type="password"
              autoComplete="off"
              data-testid="payments-square-token"
              aria-label="Square access token"
              placeholder={settings.square.accessTokenSet ? "Paste a new token to replace the saved one" : "EAAA…"}
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              className={inputClass}
            />
            <label className="mt-2 flex items-center gap-2 text-xs text-[var(--pos-text-muted)]">
              <input
                type="checkbox"
                data-testid="payments-square-sandbox"
                checked={environment === "sandbox"}
                onChange={(e) => setEnvironment(e.target.checked ? "sandbox" : "production")}
              />
              This is a sandbox (test) token
            </label>
            <button
              type="button"
              data-testid="payments-square-save-token"
              disabled={busy || (!accessToken.trim() && environment === settings.square.environment)}
              onClick={() =>
                save(
                  "Save Square access token",
                  { squareEnvironment: environment, ...(accessToken.trim() ? { squareAccessToken: accessToken.trim() } : {}) },
                  () => setAccessToken("")
                )
              }
              className={`${buttonClass} mt-2`}
            >
              Save token
            </button>
          </div>

          <div className={stepClass}>
            <p className="mb-1 text-sm font-semibold text-[var(--pos-text)]">2. Your Square Terminal</p>
            <button
              type="button"
              data-testid="payments-square-find"
              disabled={busy || !settings.square.accessTokenSet}
              onClick={() =>
                step("Look up your Square locations and Terminals", async (creds) => {
                  const found = await api.getSquareSetup(creds);
                  setSquare(found);
                  if (!locationId && found.locations[0]) setLocationId(found.locations[0].id);
                })
              }
              className={buttonClass}
            >
              Find my Terminals
            </button>
            {square && (
              <>
                {square.devices.map((d) => (
                  <div key={d.deviceId} data-testid={`payments-square-device-${d.deviceId}`} className="mt-2 flex items-center justify-between gap-2 text-sm">
                    <span className="text-[var(--pos-text)]">
                      {d.name ?? "Square Terminal"} <span className="text-xs text-[var(--pos-text-muted)]">{d.deviceId}</span>
                    </span>
                    <button
                      type="button"
                      disabled={busy || settings.square.deviceId === d.deviceId}
                      onClick={() => save("Use this Square Terminal", { squareDeviceId: d.deviceId, squareLocationId: d.locationId })}
                      className={buttonClass}
                    >
                      {settings.square.deviceId === d.deviceId ? "Chosen" : "Use this Terminal"}
                    </button>
                  </div>
                ))}
                {square.devices.length === 0 && <p className="mt-2 text-sm text-[var(--pos-text-muted)]">No Terminal is paired yet.</p>}
                <p className="mb-1 mt-3 text-xs font-semibold text-[var(--pos-text-muted)]">Pair a Terminal</p>
                <select
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  data-testid="payments-square-location"
                  aria-label="Square location"
                  className={inputClass}
                >
                  {square.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="payments-square-pair"
                  disabled={busy || !locationId}
                  onClick={() =>
                    step("Make a Square pairing code", async (creds) => setPairingCode((await api.createSquareDeviceCode(locationId, creds)).code))
                  }
                  className={`${buttonClass} mt-2`}
                >
                  Get a pairing code
                </button>
                {pairingCode && (
                  <div data-testid="payments-square-code" className="mt-3 text-sm text-[var(--pos-text)]">
                    <p className="text-2xl font-bold tracking-widest">{pairingCode}</p>
                    <p className="mt-1 text-xs text-[var(--pos-text-muted)]">
                      On the Square Terminal: tap Sign in → Use a device code, and type this code. Then press Find my Terminals again.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          <div className={stepClass}>
            <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">3. Start taking cards</p>
            <button
              type="button"
              data-testid="payments-use-square"
              disabled={busy || settings.provider === "SQUARE_TERMINAL" || !settings.square.accessTokenSet || !settings.square.deviceId}
              onClick={() => save("Take card payments with Square", { provider: "SQUARE_TERMINAL" })}
              className={primaryClass}
            >
              {settings.provider === "SQUARE_TERMINAL" ? "Taking cards with Square" : "Take cards with Square"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
