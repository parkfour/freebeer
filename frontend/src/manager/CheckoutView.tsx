// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { useStore } from "../store/useStore";
import { usePrivilegedAction } from "../components/PrivilegedActionModal";
import { api } from "../lib/api";
import type { TabOpenPolicy } from "../types";

const TAB_OPEN_POLICIES: { key: TabOpenPolicy; label: string }[] = [
  { key: "NAME_ONLY", label: "Name only" },
  { key: "CARD_FOR_ID", label: "Card for ID" },
  { key: "CARD_PREAUTH", label: "Card + preauth" },
];

/** Manager Settings -> Checkout: tab-opening policy, checkout kiosk, tip tiers, signature retention. */
export function CheckoutView() {
  const featureFlags = useStore((s) => s.featureFlags);
  const setFeatureFlags = useStore((s) => s.setFeatureFlags);
  const [savingFlag, setSavingFlag] = useState(false);
  const [tabOpenPreauthAmountInput, setTabOpenPreauthAmountInput] = useState("");
  const [tipTierLowInput, setTipTierLowInput] = useState("");
  const [tipTierMediumInput, setTipTierMediumInput] = useState("");
  const [tipTierHighInput, setTipTierHighInput] = useState("");
  const [signatureRetentionDaysInput, setSignatureRetentionDaysInput] = useState("");
  const [bottleDepositAmountInput, setBottleDepositAmountInput] = useState("");
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  // Each input resyncs only when its own saved value changes, so saving one
  // setting doesn't wipe what's being typed into another.
  const savedPreauth = featureFlags?.tabOpenPreauthAmount;
  const savedTipLow = featureFlags?.tipTierLowPercent;
  const savedTipMedium = featureFlags?.tipTierMediumPercent;
  const savedTipHigh = featureFlags?.tipTierHighPercent;
  const savedRetentionDays = featureFlags?.signatureRetentionDays;
  const savedBottleDeposit = featureFlags?.bottleDepositAmount;

  useEffect(() => {
    setTabOpenPreauthAmountInput(savedPreauth == null ? "" : String(Number(savedPreauth)));
  }, [savedPreauth]);

  useEffect(() => {
    setTipTierLowInput(savedTipLow == null ? "" : String(savedTipLow));
    setTipTierMediumInput(savedTipMedium == null ? "" : String(savedTipMedium));
    setTipTierHighInput(savedTipHigh == null ? "" : String(savedTipHigh));
  }, [savedTipLow, savedTipMedium, savedTipHigh]);

  useEffect(() => {
    setSignatureRetentionDaysInput(savedRetentionDays == null ? "" : String(savedRetentionDays));
  }, [savedRetentionDays]);

  useEffect(() => {
    setBottleDepositAmountInput(savedBottleDeposit == null ? "" : String(Number(savedBottleDeposit)));
  }, [savedBottleDeposit]);

  async function handleToggleFeature(key: "kioskCheckoutEnabled" | "bottleDepositEnabled", current: boolean, label: string) {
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

  async function handleTabOpenPolicyClick(policy: TabOpenPolicy) {
    if (!featureFlags || policy === featureFlags.tabOpenPolicy) return;
    setSavingFlag(true);
    try {
      await requestAction("Change tab opening policy", async (creds) => {
        const updated = await api.updateFeatureFlags({ tabOpenPolicy: policy }, creds);
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  async function handleSaveTabOpenPreauthAmount() {
    const amount = Number(tabOpenPreauthAmountInput);
    if (!Number.isFinite(amount) || amount <= 0) return;
    setSavingFlag(true);
    try {
      await requestAction("Set tab preauth hold amount", async (creds) => {
        const updated = await api.updateFeatureFlags({ tabOpenPreauthAmount: amount }, creds);
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  async function handleSaveTipTiers() {
    const low = Number(tipTierLowInput);
    const medium = Number(tipTierMediumInput);
    const high = Number(tipTierHighInput);
    if (![low, medium, high].every((n) => Number.isInteger(n) && n >= 1 && n <= 100)) return;
    setSavingFlag(true);
    try {
      await requestAction("Set tip tiers", async (creds) => {
        const updated = await api.updateFeatureFlags(
          { tipTierLowPercent: low, tipTierMediumPercent: medium, tipTierHighPercent: high },
          creds
        );
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  async function handleSaveSignatureRetentionDays() {
    const days = Number(signatureRetentionDaysInput);
    if (!Number.isInteger(days) || days <= 0) return;
    setSavingFlag(true);
    try {
      await requestAction("Set signature retention", async (creds) => {
        const updated = await api.updateFeatureFlags({ signatureRetentionDays: days }, creds);
        setFeatureFlags(updated);
      });
    } catch {
      // cancelled
    } finally {
      setSavingFlag(false);
    }
  }

  async function handleSaveBottleDepositAmount() {
    const amount = Number(bottleDepositAmountInput);
    if (!Number.isFinite(amount) || amount <= 0) return;
    setSavingFlag(true);
    try {
      await requestAction("Set bottle/can deposit amount", async (creds) => {
        const updated = await api.updateFeatureFlags({ bottleDepositAmount: amount }, creds);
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
      <h2 className="mb-5 text-lg font-bold text-[var(--pos-text)]">Checkout</h2>

      {!featureFlags && <p className="text-sm text-[var(--pos-text-muted)]">Loading...</p>}

      {featureFlags && (
        <>
          <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Tab opening</p>
          <div className="mb-3 grid grid-cols-3 gap-2">
            {TAB_OPEN_POLICIES.map(({ key, label }) => {
              const active = featureFlags.tabOpenPolicy === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`tab-open-policy-${key}`}
                  aria-pressed={active}
                  disabled={savingFlag}
                  onClick={() => handleTabOpenPolicyClick(key)}
                  className={`rounded-[var(--pos-radius-control)] border p-2 text-xs font-semibold disabled:opacity-60 ${
                    active ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {featureFlags.tabOpenPolicy === "CARD_PREAUTH" && (
            <label className="mb-1 block text-xs font-semibold text-[var(--pos-text-muted)]">
              Preauth hold amount
              <div className="mt-1 flex gap-2">
                <input
                  type="number"
                  min={0.01}
                  step={1}
                  data-testid="tab-open-preauth-amount-input"
                  value={tabOpenPreauthAmountInput}
                  onChange={(e) => setTabOpenPreauthAmountInput(e.target.value)}
                  className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                    px-3 py-2 text-sm text-[var(--pos-text)]"
                />
                <button
                  type="button"
                  data-testid="tab-open-preauth-amount-save"
                  disabled={savingFlag}
                  onClick={handleSaveTabOpenPreauthAmount}
                  className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2 text-sm
                    font-semibold text-[var(--pos-text)] disabled:opacity-60"
                >
                  Save
                </button>
              </div>
            </label>
          )}

          <p className="mb-2 mt-4 text-sm font-semibold text-[var(--pos-text)]">Checkout Kiosk</p>
          <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
            Customer-facing tip + on-screen-signature flow after a card charge, on terminals set up as
            touch-capable. Card tender only — cash is unaffected.
          </p>
          <button
            type="button"
            data-testid="feature-flag-kioskCheckoutEnabled"
            aria-pressed={featureFlags.kioskCheckoutEnabled}
            disabled={savingFlag}
            onClick={() => handleToggleFeature("kioskCheckoutEnabled", featureFlags.kioskCheckoutEnabled, "Checkout kiosk")}
            className={`mb-3 flex w-full items-center justify-between rounded-[var(--pos-radius-control)] border p-3 text-left text-sm
              disabled:opacity-60 ${
                featureFlags.kioskCheckoutEnabled ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"
              }`}
          >
            <span className="text-[var(--pos-text)]">Checkout kiosk</span>
            <span className={featureFlags.kioskCheckoutEnabled ? "font-semibold text-[var(--pos-accent)]" : "text-[var(--pos-text-muted)]"}>
              {featureFlags.kioskCheckoutEnabled ? "On" : "Off"}
            </span>
          </button>

          <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Tip tiers (%)</p>
          <div className="mb-2 grid grid-cols-3 gap-2">
            <input
              type="number"
              min={1}
              max={100}
              aria-label="Low tip tier percent"
              data-testid="tip-tier-low-input"
              value={tipTierLowInput}
              onChange={(e) => setTipTierLowInput(e.target.value)}
              className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
            />
            <input
              type="number"
              min={1}
              max={100}
              aria-label="Medium tip tier percent"
              data-testid="tip-tier-medium-input"
              value={tipTierMediumInput}
              onChange={(e) => setTipTierMediumInput(e.target.value)}
              className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
            />
            <input
              type="number"
              min={1}
              max={100}
              aria-label="High tip tier percent"
              data-testid="tip-tier-high-input"
              value={tipTierHighInput}
              onChange={(e) => setTipTierHighInput(e.target.value)}
              className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
            />
          </div>
          <button
            type="button"
            data-testid="tip-tiers-save"
            disabled={savingFlag}
            onClick={handleSaveTipTiers}
            className="mb-3 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm
              font-semibold text-[var(--pos-text)] disabled:opacity-60"
          >
            Save tip tiers
          </button>

          <label className="mb-1 block text-xs font-semibold text-[var(--pos-text-muted)]">
            Signature retention (days)
            <div className="mt-1 flex gap-2">
              <input
                type="number"
                min={1}
                step={1}
                data-testid="signature-retention-days-input"
                value={signatureRetentionDaysInput}
                onChange={(e) => setSignatureRetentionDaysInput(e.target.value)}
                className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                  px-3 py-2 text-sm text-[var(--pos-text)]"
              />
              <button
                type="button"
                data-testid="signature-retention-days-save"
                disabled={savingFlag}
                onClick={handleSaveSignatureRetentionDays}
                className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2 text-sm
                  font-semibold text-[var(--pos-text)] disabled:opacity-60"
              >
                Save
              </button>
            </div>
          </label>

          <p className="mb-2 mt-4 text-sm font-semibold text-[var(--pos-text)]">Bottle/Can Deposit</p>
          <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
            A state-mandated flat fee charged once per canned/bottled item sold (not growlers or crowlers). Off by
            default — turn this on only if your state requires it, and set your state's real rate.
          </p>
          <button
            type="button"
            data-testid="feature-flag-bottleDepositEnabled"
            aria-pressed={featureFlags.bottleDepositEnabled}
            disabled={savingFlag}
            onClick={() => handleToggleFeature("bottleDepositEnabled", featureFlags.bottleDepositEnabled, "bottle/can deposit")}
            className={`mb-3 flex w-full items-center justify-between rounded-[var(--pos-radius-control)] border p-3 text-left text-sm
              disabled:opacity-60 ${
                featureFlags.bottleDepositEnabled ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"
              }`}
          >
            <span className="text-[var(--pos-text)]">Bottle/can deposit</span>
            <span className={featureFlags.bottleDepositEnabled ? "font-semibold text-[var(--pos-accent)]" : "text-[var(--pos-text-muted)]"}>
              {featureFlags.bottleDepositEnabled ? "On" : "Off"}
            </span>
          </button>

          {featureFlags.bottleDepositEnabled && (
            <label className="mb-1 block text-xs font-semibold text-[var(--pos-text-muted)]">
              Deposit amount (per item)
              <div className="mt-1 flex gap-2">
                <input
                  type="number"
                  min={0.01}
                  step={0.01}
                  data-testid="bottle-deposit-amount-input"
                  value={bottleDepositAmountInput}
                  onChange={(e) => setBottleDepositAmountInput(e.target.value)}
                  className="flex-1 rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)]
                    px-3 py-2 text-sm text-[var(--pos-text)]"
                />
                <button
                  type="button"
                  data-testid="bottle-deposit-amount-save"
                  disabled={savingFlag}
                  onClick={handleSaveBottleDepositAmount}
                  className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-2 text-sm
                    font-semibold text-[var(--pos-text)] disabled:opacity-60"
                >
                  Save
                </button>
              </div>
            </label>
          )}
        </>
      )}
    </div>
  );
}
