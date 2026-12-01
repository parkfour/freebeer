// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import type {
  ItemCategory,
  PricingRule,
  PricingRuleDiscountType,
  PricingRuleScheduleType,
  PricingRuleScopeType,
  PricingRuleWriteInput,
} from "../types";

const CATEGORIES: ItemCategory[] = ["DRAFT", "CAN_BOTTLE", "MERCH", "FOOD"];
const DAYS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

function emptyForm(): PricingRuleWriteInput {
  return {
    name: "",
    scopeType: "CATEGORY",
    categoryScope: "DRAFT",
    scheduleType: "RECURRING",
    recurringDaysOfWeek: [1, 2, 3, 4, 5],
    recurringStartTime: "16:00",
    recurringEndTime: "18:00",
    discountType: "PERCENT_OFF",
    discountValue: 20,
  };
}

function formFromRule(rule: PricingRule): PricingRuleWriteInput {
  return {
    name: rule.name,
    active: rule.active,
    scopeType: rule.scopeType,
    categoryScope: rule.categoryScope ?? undefined,
    tapId: rule.tapId ?? undefined,
    itemId: rule.itemId ?? undefined,
    variantId: rule.variantId ?? undefined,
    scheduleType: rule.scheduleType,
    recurringDaysOfWeek: rule.recurringDaysOfWeek.length ? rule.recurringDaysOfWeek : [1, 2, 3, 4, 5],
    recurringStartTime: rule.recurringStartTime ?? "16:00",
    recurringEndTime: rule.recurringEndTime ?? "18:00",
    rangeStart: rule.rangeStart ?? undefined,
    rangeEnd: rule.rangeEnd ?? undefined,
    discountType: rule.discountType,
    discountValue: Number(rule.discountValue),
  };
}

function scopeSummary(rule: PricingRule, taps: { id: string; beerName: string }[], items: { id: string; name: string }[]): string {
  if (rule.scopeType === "CATEGORY") return rule.categoryScope ?? "";
  if (rule.scopeType === "TAP") return taps.find((t) => t.id === rule.tapId)?.beerName ?? "(deleted tap)";
  if (rule.scopeType === "ITEM") return items.find((i) => i.id === rule.itemId)?.name ?? "(deleted item)";
  return "One variant";
}

function scheduleSummary(rule: PricingRule): string {
  if (rule.scheduleType === "RECURRING") {
    const days = rule.recurringDaysOfWeek.map((d) => DAYS[d]?.label).join("/");
    return `${days} ${rule.recurringStartTime}–${rule.recurringEndTime}`;
  }
  if (rule.scheduleType === "DATE_RANGE") {
    return `${rule.rangeStart ? new Date(rule.rangeStart).toLocaleDateString() : "?"} – ${rule.rangeEnd ? new Date(rule.rangeEnd).toLocaleDateString() : "?"}`;
  }
  return rule.manualActivatedAt ? "Manually ON" : "Manual (off)";
}

/**
 * Owner reporting's twin for pricing — same privileged-modal pattern
 * (usePrivilegedAction) as CashDrawerSetupModal/OwnerReportsModal. The
 * list GET is routine (no privilege needed, see adminPricingRules.ts);
 * every create/update/delete/activate/deactivate goes through the
 * step-up flow.
 */
export function PricingRulesModal() {
  const isOpen = useStore((s) => s.pricingRulesOpen);
  const close = useStore((s) => s.closePricingRules);
  const taps = useStore((s) => s.taps);
  const items = useStore((s) => s.items);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [rules, setRules] = useState<PricingRule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null | "new">(null);
  const [form, setForm] = useState<PricingRuleWriteInput>(emptyForm());
  const [saving, setSaving] = useState(false);

  function loadRules() {
    api.getPricingRules().then(setRules).catch((err) => setError(err instanceof Error ? err.message : "Failed to load pricing rules."));
  }

  useEffect(() => {
    if (isOpen) loadRules();
  }, [isOpen]);

  if (!isOpen) return null;

  function startCreate() {
    setForm(emptyForm());
    setEditingId("new");
    setError(null);
  }

  function startEdit(rule: PricingRule) {
    setForm(formFromRule(rule));
    setEditingId(rule.id);
    setError(null);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      await requestAction(editingId === "new" ? "Create pricing rule" : "Update pricing rule", async (creds) => {
        if (editingId === "new") await api.createPricingRule(form, creds);
        else if (editingId) await api.updatePricingRule(editingId, form, creds);
        setEditingId(null);
        loadRules();
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await requestAction("Delete pricing rule", async (creds) => {
        await api.deletePricingRule(id, creds);
        loadRules();
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  async function handleToggleManual(rule: PricingRule) {
    setError(null);
    const turningOn = !rule.manualActivatedAt;
    try {
      await requestAction(turningOn ? "Activate pricing rule" : "Deactivate pricing rule", async (creds) => {
        if (turningOn) await api.activatePricingRule(rule.id, creds);
        else await api.deactivatePricingRule(rule.id, creds);
        loadRules();
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  function toggleDay(day: number) {
    setForm((f) => ({
      ...f,
      recurringDaysOfWeek: f.recurringDaysOfWeek?.includes(day)
        ? f.recurringDaysOfWeek.filter((d) => d !== day)
        : [...(f.recurringDaysOfWeek ?? []), day].sort(),
    }));
  }

  const isEditing = editingId !== null;

  return (
    <>
      {privilegedActionModal}
      <div role="dialog" aria-modal="true" aria-label="Pricing Rules" className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4" onClick={close}>
        <div
          className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--pos-text)]">Pricing Rules</h2>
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
                data-testid="pricing-rule-new"
                onClick={startCreate}
                className="mb-4 rounded-[var(--pos-radius-control)] border border-[var(--pos-accent)] px-4 py-2 text-sm font-semibold text-[var(--pos-accent)]"
              >
                New Rule
              </button>

              <div className="space-y-2">
                {rules.map((rule) => (
                  <div key={rule.id} data-testid={`pricing-rule-${rule.id}`} className="rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-semibold text-[var(--pos-text)]">{rule.name}</span>
                      <span className={rule.active ? "text-xs font-semibold text-[var(--pos-success)]" : "text-xs text-[var(--pos-text-muted)]"}>
                        {rule.active ? "Active" : "Paused"}
                      </span>
                    </div>
                    <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
                      {scopeSummary(rule, taps, items)} • {scheduleSummary(rule)} •{" "}
                      {rule.discountType === "PERCENT_OFF"
                        ? `${Number(rule.discountValue)}% off`
                        : rule.discountType === "AMOUNT_OFF"
                          ? `$${Number(rule.discountValue).toFixed(2)} off`
                          : `$${Number(rule.discountValue).toFixed(2)} flat`}
                    </p>
                    <div className="flex gap-2">
                      {rule.scheduleType === "MANUAL" && (
                        <button
                          type="button"
                          data-testid={`pricing-rule-${rule.id}-toggle`}
                          onClick={() => handleToggleManual(rule)}
                          className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5 text-xs font-semibold text-[var(--pos-text)]"
                        >
                          {rule.manualActivatedAt ? "Deactivate" : "Activate"}
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`pricing-rule-${rule.id}-edit`}
                        onClick={() => startEdit(rule)}
                        className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5 text-xs font-semibold text-[var(--pos-text)]"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        data-testid={`pricing-rule-${rule.id}-delete`}
                        onClick={() => handleDelete(rule.id)}
                        className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5 text-xs font-semibold text-[var(--pos-danger)]"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
                {rules.length === 0 && <p className="text-sm text-[var(--pos-text-muted)]">No pricing rules yet.</p>}
              </div>
            </>
          )}

          {isEditing && (
            <div>
              <label className="mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]">
                Name
                <input
                  type="text"
                  data-testid="pricing-rule-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                />
              </label>

              <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Applies to</p>
              <div className="mb-3 grid grid-cols-4 gap-2">
                {(["CATEGORY", "TAP", "ITEM", "VARIANT"] as PricingRuleScopeType[]).map((scopeType) => (
                  <button
                    key={scopeType}
                    type="button"
                    data-testid={`pricing-rule-scope-${scopeType}`}
                    aria-pressed={form.scopeType === scopeType}
                    onClick={() => setForm((f) => ({ ...f, scopeType, categoryScope: undefined, tapId: undefined, itemId: undefined, variantId: undefined }))}
                    className={`rounded-[var(--pos-radius-control)] border py-2 text-xs font-semibold ${form.scopeType === scopeType ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"}`}
                  >
                    {scopeType === "CATEGORY" ? "Category" : scopeType === "TAP" ? "Tap" : scopeType === "ITEM" ? "Item" : "Variant"}
                  </button>
                ))}
              </div>

              {form.scopeType === "CATEGORY" && (
                <select
                  data-testid="pricing-rule-category-select"
                  value={form.categoryScope ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, categoryScope: e.target.value as ItemCategory }))}
                  className="mb-3 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
              {form.scopeType === "TAP" && (
                <select
                  data-testid="pricing-rule-tap-select"
                  value={form.tapId ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, tapId: e.target.value }))}
                  className="mb-3 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                >
                  <option value="">Select a tap…</option>
                  {taps.map((t) => (
                    <option key={t.id} value={t.id}>
                      Tap {t.tapNumber} — {t.beerName}
                    </option>
                  ))}
                </select>
              )}
              {form.scopeType === "ITEM" && (
                <select
                  data-testid="pricing-rule-item-select"
                  value={form.itemId ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, itemId: e.target.value }))}
                  className="mb-3 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                >
                  <option value="">Select an item…</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              )}
              {form.scopeType === "VARIANT" && (
                <select
                  data-testid="pricing-rule-variant-select"
                  value={form.variantId ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, variantId: e.target.value }))}
                  className="mb-3 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
                >
                  <option value="">Select a variant…</option>
                  {items.flatMap((i) => i.variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {i.name} — {v.name}
                    </option>
                  )))}
                </select>
              )}

              <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Schedule</p>
              <div className="mb-3 grid grid-cols-3 gap-2">
                {(["RECURRING", "DATE_RANGE", "MANUAL"] as PricingRuleScheduleType[]).map((scheduleType) => (
                  <button
                    key={scheduleType}
                    type="button"
                    data-testid={`pricing-rule-schedule-${scheduleType}`}
                    aria-pressed={form.scheduleType === scheduleType}
                    onClick={() => setForm((f) => ({ ...f, scheduleType }))}
                    className={`rounded-[var(--pos-radius-control)] border py-2 text-xs font-semibold ${form.scheduleType === scheduleType ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"}`}
                  >
                    {scheduleType === "RECURRING" ? "Recurring" : scheduleType === "DATE_RANGE" ? "Date Range" : "Manual"}
                  </button>
                ))}
              </div>

              {form.scheduleType === "RECURRING" && (
                <div className="mb-3">
                  <div className="mb-2 flex gap-1">
                    {DAYS.map((d) => (
                      <button
                        key={d.value}
                        type="button"
                        data-testid={`pricing-rule-day-${d.value}`}
                        aria-pressed={form.recurringDaysOfWeek?.includes(d.value)}
                        onClick={() => toggleDay(d.value)}
                        className={`flex-1 rounded-[var(--pos-radius-control)] border py-1.5 text-xs font-semibold ${form.recurringDaysOfWeek?.includes(d.value) ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"}`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                      Start
                      <input
                        type="time"
                        data-testid="pricing-rule-start-time"
                        value={form.recurringStartTime ?? ""}
                        onChange={(e) => setForm((f) => ({ ...f, recurringStartTime: e.target.value }))}
                        className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                      End
                      <input
                        type="time"
                        data-testid="pricing-rule-end-time"
                        value={form.recurringEndTime ?? ""}
                        onChange={(e) => setForm((f) => ({ ...f, recurringEndTime: e.target.value }))}
                        className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                      />
                    </label>
                  </div>
                </div>
              )}
              {form.scheduleType === "DATE_RANGE" && (
                <div className="mb-3 grid grid-cols-2 gap-2">
                  <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                    From
                    <input
                      type="datetime-local"
                      data-testid="pricing-rule-range-start"
                      value={form.rangeStart?.slice(0, 16) ?? ""}
                      onChange={(e) => setForm((f) => ({ ...f, rangeStart: e.target.value }))}
                      className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[var(--pos-text-muted)]">
                    To
                    <input
                      type="datetime-local"
                      data-testid="pricing-rule-range-end"
                      value={form.rangeEnd?.slice(0, 16) ?? ""}
                      onChange={(e) => setForm((f) => ({ ...f, rangeEnd: e.target.value }))}
                      className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-2 py-2 text-sm text-[var(--pos-text)]"
                    />
                  </label>
                </div>
              )}
              {form.scheduleType === "MANUAL" && (
                <p className="mb-3 text-xs text-[var(--pos-text-muted)]">
                  Save the rule, then use its Activate/Deactivate button on the list to turn it on and off in the moment.
                </p>
              )}

              <p className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Discount</p>
              <div className="mb-3 grid grid-cols-3 gap-2">
                {(["PERCENT_OFF", "AMOUNT_OFF", "FLAT_PRICE"] as PricingRuleDiscountType[]).map((discountType) => (
                  <button
                    key={discountType}
                    type="button"
                    data-testid={`pricing-rule-discount-${discountType}`}
                    aria-pressed={form.discountType === discountType}
                    onClick={() => setForm((f) => ({ ...f, discountType }))}
                    className={`rounded-[var(--pos-radius-control)] border py-2 text-xs font-semibold ${form.discountType === discountType ? "border-[var(--pos-accent)] text-[var(--pos-text)]" : "border-[var(--pos-surface-border)] text-[var(--pos-text-muted)]"}`}
                  >
                    {discountType === "PERCENT_OFF" ? "% Off" : discountType === "AMOUNT_OFF" ? "$ Off" : "Flat Price"}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={0}
                step={0.01}
                data-testid="pricing-rule-discount-value"
                value={form.discountValue}
                onChange={(e) => setForm((f) => ({ ...f, discountValue: Number(e.target.value) }))}
                className="mb-4 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
              />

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
                  data-testid="pricing-rule-save"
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
