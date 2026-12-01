// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import type { Tax, TaxCategory, TaxCategoryWriteInput, TaxWriteInput } from "../types";

const inputClass =
  "mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]";
const labelClass = "mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]";
const smallButtonClass = "rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5 text-xs font-semibold";

/** "6.25%" or "$0.10/item". */
function describeTaxRate(tax: Pick<Tax, "kind" | "amount">): string {
  return tax.kind === "FLAT_PER_ITEM" ? `$${Number(tax.amount).toFixed(2)}/item` : `${Number(tax.amount)}%`;
}

function describeCategoryTaxes(category: TaxCategory): string {
  const active = (category.taxes ?? []).filter((t) => t.active);
  return active.length ? active.map(describeTaxRate).join(" + ") : "no tax";
}

function emptyCategoryForm(): TaxCategoryWriteInput {
  return { name: "", taxIds: [] };
}

function emptyTaxForm(taxes: Tax[]): TaxWriteInput {
  return { name: "", kind: "PERCENT", amount: 0, compound: false, sortOrder: Math.max(0, ...taxes.map((t) => t.sortOrder)) + 1, active: true };
}

type Editing = { type: "category" | "tax"; id: string | "new" } | null;

/**
 * Owner-managed taxes and the tax categories that bundle them — e.g. a
 * state sales tax, a city tax and a liquor tax, with "Alcohol" charging all
 * three and "Food" only the first two. Same privileged-modal pattern as
 * PricingRulesModal. There's no general item editor (see items.ts's PATCH
 * doc comment), so the item-assignment table below is the one place an
 * owner sets an item's tax category. Taxes are retired, never deleted:
 * past payments' tax lines name them.
 */
export function TaxCategoriesModal() {
  const isOpen = useStore((s) => s.taxCategoriesOpen);
  const close = useStore((s) => s.closeTaxCategories);
  const items = useStore((s) => s.items);
  const updateItemFields = useStore((s) => s.updateItemFields);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [categories, setCategories] = useState<TaxCategory[]>([]);
  const [taxes, setTaxes] = useState<Tax[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [form, setForm] = useState<TaxCategoryWriteInput>(emptyCategoryForm());
  const [taxForm, setTaxForm] = useState<TaxWriteInput>(emptyTaxForm([]));
  const [saving, setSaving] = useState(false);
  const [assigningItemId, setAssigningItemId] = useState<string | null>(null);

  function load() {
    Promise.all([api.getTaxCategories(), api.getTaxes()])
      .then(([c, t]) => {
        setCategories(c);
        setTaxes(t);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load taxes."));
  }

  useEffect(() => {
    if (isOpen) load();
  }, [isOpen]);

  if (!isOpen) return null;

  function startCategory(category?: TaxCategory) {
    setForm(category ? { name: category.name, taxIds: (category.taxes ?? []).map((t) => t.id), isDefault: category.isDefault } : emptyCategoryForm());
    setEditing({ type: "category", id: category?.id ?? "new" });
    setError(null);
  }

  function startTax(tax?: Tax) {
    setTaxForm(
      tax
        ? { name: tax.name, kind: tax.kind, amount: Number(tax.amount), compound: tax.compound, sortOrder: tax.sortOrder, active: tax.active }
        : emptyTaxForm(taxes)
    );
    setEditing({ type: "tax", id: tax?.id ?? "new" });
    setError(null);
  }

  function toggleCategoryTax(taxId: string) {
    setForm((f) => ({ ...f, taxIds: f.taxIds.includes(taxId) ? f.taxIds.filter((id) => id !== taxId) : [...f.taxIds, taxId] }));
  }

  async function handleSave() {
    if (!editing) return;
    const { type, id } = editing;
    setSaving(true);
    setError(null);
    try {
      await requestAction(`${id === "new" ? "Create" : "Update"} ${type === "tax" ? "tax" : "tax category"}`, async (creds) => {
        if (type === "tax") {
          if (id === "new") await api.createTax(taxForm, creds);
          else await api.updateTax(id, taxForm, creds);
        } else if (id === "new") await api.createTaxCategory(form, creds);
        else await api.updateTaxCategory(id, form, creds);
        setEditing(null);
        load();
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
      await requestAction("Delete tax category", async (creds) => {
        await api.deleteTaxCategory(id, creds);
        load();
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    }
  }

  async function handleAssign(itemId: string, taxCategoryId: string) {
    setAssigningItemId(itemId);
    setError(null);
    try {
      await requestAction("Set item tax category", async (creds) => {
        const updated = await api.setItemTaxCategory(itemId, taxCategoryId, creds);
        updateItemFields(updated);
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setAssigningItemId(null);
    }
  }


  return (
    <>
      {privilegedActionModal}
      <div role="dialog" aria-modal="true" aria-label="Taxes" className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4" onClick={close}>
        <div
          className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--pos-text)]">Taxes</h2>
            <button type="button" onClick={close} aria-label="Close">
              <X size={20} className="text-[var(--pos-text-muted)]" />
            </button>
          </div>

          {error && (
            <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
              {error}
            </p>
          )}

          {!editing && (
            <>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-[var(--pos-text)]">Taxes</p>
                <button type="button" data-testid="tax-new" onClick={() => startTax()} className={`${smallButtonClass} border-[var(--pos-accent)] text-[var(--pos-accent)]`}>
                  New Tax
                </button>
              </div>
              <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
                Each tax you charge and remit separately. Applied in order; a compound tax is charged on the price plus the taxes before it.
              </p>
              <div className="mb-5 space-y-1">
                {taxes.map((tax) => (
                  <div
                    key={tax.id}
                    data-testid={`tax-${tax.id}`}
                    className={`flex items-center justify-between gap-2 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-2 ${tax.active ? "" : "opacity-60"}`}
                  >
                    <span className="text-sm text-[var(--pos-text)]">
                      <span className="font-semibold">{tax.name}</span> {describeTaxRate(tax)}
                      {tax.compound && <span className="text-xs text-[var(--pos-text-muted)]"> • compound</span>}
                      {!tax.active && <span className="text-xs text-[var(--pos-text-muted)]"> • retired</span>}
                    </span>
                    <button type="button" data-testid={`tax-${tax.id}-edit`} onClick={() => startTax(tax)} className={`${smallButtonClass} text-[var(--pos-text)]`}>
                      Edit
                    </button>
                  </div>
                ))}
                {taxes.length === 0 && <p className="text-sm text-[var(--pos-text-muted)]">No taxes yet.</p>}
              </div>

              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-[var(--pos-text)]">Tax categories</p>
                <button
                  type="button"
                  data-testid="tax-category-new"
                  onClick={() => startCategory()}
                  className={`${smallButtonClass} border-[var(--pos-accent)] text-[var(--pos-accent)]`}
                >
                  New Tax Category
                </button>
              </div>

              <div className="space-y-2">
                {categories.map((category) => (
                  <div key={category.id} data-testid={`tax-category-${category.id}`} className="rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--pos-text)]">{category.name}</span>
                      <span className="text-xs text-[var(--pos-text-muted)]">
                        {category.isDefault && <span className="font-semibold text-[var(--pos-accent)]">Default</span>}
                      </span>
                    </div>
                    <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
                      {(category.taxes ?? []).filter((t) => t.active).map((t) => `${t.name} ${describeTaxRate(t)}`).join(" + ") || "No tax"}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        data-testid={`tax-category-${category.id}-edit`}
                        onClick={() => startCategory(category)}
                        className={`${smallButtonClass} text-[var(--pos-text)]`}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        data-testid={`tax-category-${category.id}-delete`}
                        onClick={() => handleDelete(category.id)}
                        className={`${smallButtonClass} text-[var(--pos-danger)]`}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
                {categories.length === 0 && <p className="text-sm text-[var(--pos-text-muted)]">No tax categories yet.</p>}
              </div>

              <p className="mb-2 mt-5 text-sm font-semibold text-[var(--pos-text)]">Assign items</p>
              <p className="mb-2 text-xs text-[var(--pos-text-muted)]">Every menu item is charged its assigned category's taxes.</p>
              <div className="space-y-1">
                {items.map((item) => (
                  <div key={item.id} data-testid={`item-tax-assignment-${item.id}`} className="flex items-center justify-between gap-2 rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-2">
                    <span className="text-sm text-[var(--pos-text)]">
                      {item.name} <span className="text-xs text-[var(--pos-text-muted)]">({item.category})</span>
                    </span>
                    <select
                      data-testid={`item-tax-category-select-${item.id}`}
                      value={item.taxCategoryId}
                      disabled={assigningItemId === item.id}
                      onChange={(e) => handleAssign(item.id, e.target.value)}
                      className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-2 py-1 text-xs text-[var(--pos-text)] disabled:opacity-60"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({describeCategoryTaxes(c)})
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
                {items.length === 0 && <p className="text-sm text-[var(--pos-text-muted)]">No items yet.</p>}
              </div>
            </>
          )}

          {editing?.type === "category" && (
            <div>
              <label className={labelClass}>
                Name
                <input
                  type="text"
                  data-testid="tax-category-name"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  className={inputClass}
                />
              </label>

              <fieldset className="mb-3">
                <legend className="mb-1 text-xs font-semibold text-[var(--pos-text-muted)]">Taxes charged</legend>
                {taxes.map((tax) => (
                  <label key={tax.id} className="flex items-center gap-2 py-1 text-sm text-[var(--pos-text)]">
                    <input
                      type="checkbox"
                      data-testid={`tax-category-tax-${tax.id}`}
                      checked={form.taxIds.includes(tax.id)}
                      onChange={() => toggleCategoryTax(tax.id)}
                    />
                    {tax.name} <span className="text-xs text-[var(--pos-text-muted)]">{describeTaxRate(tax)}{!tax.active && " • retired"}</span>
                  </label>
                ))}
                {taxes.length === 0 && <p className="text-sm text-[var(--pos-text-muted)]">Add a tax first.</p>}
              </fieldset>

              <Toggle testId="tax-category-default-toggle" label="Default category for new items" on={!!form.isDefault} onToggle={() => setForm((f) => ({ ...f, isDefault: !f.isDefault }))} />
            </div>
          )}

          {editing?.type === "tax" && (
            <div>
              <label className={labelClass}>
                Name
                <input
                  type="text"
                  data-testid="tax-name"
                  value={taxForm.name}
                  onChange={(e) => setTaxForm((f) => ({ ...f, name: e.target.value }))}
                  className={inputClass}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className={labelClass}>
                  Type
                  <select
                    data-testid="tax-kind"
                    value={taxForm.kind}
                    onChange={(e) => setTaxForm((f) => ({ ...f, kind: e.target.value as Tax["kind"] }))}
                    className={inputClass}
                  >
                    <option value="PERCENT">Percent of price</option>
                    <option value="FLAT_PER_ITEM">Flat amount per item</option>
                  </select>
                </label>
                <label className={labelClass}>
                  {taxForm.kind === "PERCENT" ? "Rate (%)" : "Amount ($ per item)"}
                  <input
                    type="number"
                    min={0}
                    max={taxForm.kind === "PERCENT" ? 100 : undefined}
                    step="any"
                    data-testid="tax-amount"
                    value={taxForm.amount}
                    onChange={(e) => setTaxForm((f) => ({ ...f, amount: Number(e.target.value) }))}
                    className={inputClass}
                  />
                </label>
              </div>
              <label className={labelClass}>
                Order (lower applies first)
                <input
                  type="number"
                  step={1}
                  data-testid="tax-order"
                  value={taxForm.sortOrder}
                  onChange={(e) => setTaxForm((f) => ({ ...f, sortOrder: Number(e.target.value) }))}
                  className={inputClass}
                />
              </label>
              <Toggle
                testId="tax-compound-toggle"
                label="Compound — charged on the price plus the taxes before it"
                on={taxForm.compound}
                onToggle={() => setTaxForm((f) => ({ ...f, compound: !f.compound }))}
              />
              <Toggle testId="tax-active-toggle" label="Charged (off retires it)" on={taxForm.active} onToggle={() => setTaxForm((f) => ({ ...f, active: !f.active }))} />
            </div>
          )}

          {editing && (
            <div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm font-semibold text-[var(--pos-text)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid={editing.type === "tax" ? "tax-save" : "tax-category-save"}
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

function Toggle({ testId, label, on, onToggle }: { testId: string; label: string; on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={on}
      onClick={onToggle}
      className={`mb-3 flex w-full items-center justify-between gap-2 rounded-[var(--pos-radius-control)] border p-3 text-left text-sm ${
        on ? "border-[var(--pos-accent)]" : "border-[var(--pos-surface-border)]"
      }`}
    >
      <span className="text-[var(--pos-text)]">{label}</span>
      <span className={on ? "font-semibold text-[var(--pos-accent)]" : "text-[var(--pos-text-muted)]"}>{on ? "On" : "Off"}</span>
    </button>
  );
}
