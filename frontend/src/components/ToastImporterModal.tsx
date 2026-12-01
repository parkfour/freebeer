// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState } from "react";
import type { DragEvent } from "react";
import { Upload, X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";
import type { ItemCategory, ToastImportCommitResult, ToastParsedItem, ToastParseWarning } from "../types";

const CATEGORY_OPTIONS: ItemCategory[] = ["DRAFT", "CAN_BOTTLE", "MERCH", "FOOD"];
const CATEGORY_LABELS: Record<ItemCategory, string> = {
  DRAFT: "Draft Beer",
  CAN_BOTTLE: "Cans/Bottles",
  MERCH: "Merch",
  FOOD: "Food",
};

type Step = "upload" | "preview" | "done";

export function ToastImporterModal() {
  const isOpen = useStore((s) => s.toastImportOpen);
  const close = useStore((s) => s.closeToastImport);
  const setItems = useStore((s) => s.setItems);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const [step, setStep] = useState<Step>("upload");
  const [dragActive, setDragActive] = useState(false);
  const [previewItems, setPreviewItems] = useState<ToastParsedItem[]>([]);
  const [warnings, setWarnings] = useState<ToastParseWarning[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ToastImportCommitResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  function reset() {
    setStep("upload");
    setPreviewItems([]);
    setWarnings([]);
    setError(null);
    setResult(null);
    setDragActive(false);
  }

  function handleClose() {
    reset();
    close();
  }

  async function handleFile(file: File) {
    setError(null);
    setLoading(true);
    try {
      const text = await file.text();
      const preview = await api.previewToastMenuImport(text);
      setPreviewItems(preview.items);
      setWarnings(preview.warnings);
      setStep("preview");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not parse this file.");
    } finally {
      setLoading(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  }

  function handleCategoryOverride(index: number, category: ItemCategory) {
    setPreviewItems((prev) =>
      prev.map((item, i) => (i === index ? { ...item, category, requiresTapAssignment: category === "DRAFT" } : item))
    );
  }

  async function handleConfirmImport() {
    setLoading(true);
    setError(null);
    try {
      await requestAction("Import menu", async (creds) => {
        const commitResult = await api.commitToastMenuImport(previewItems, creds);
        setResult(commitResult);
        setStep("done");
        setItems(await api.getItems());
      });
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const tapAssignmentCount = previewItems.filter((i) => i.requiresTapAssignment).length;

  return (
    <>
    {privilegedActionModal}
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Import Toast menu"
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
      onClick={handleClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">Import Toast Menu</h2>
          <button type="button" onClick={handleClose} aria-label="Close">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>

        {error && (
          <p data-testid="toast-import-error" className="mb-3 text-sm text-[var(--pos-danger)]">
            {error}
          </p>
        )}

        {step === "upload" && (
          <div
            data-testid="toast-import-dropzone"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed
              p-12 text-center transition-colors ${
                dragActive ? "border-[var(--pos-accent)] bg-[var(--pos-accent)]/10" : "border-[var(--pos-surface-border)] hover:border-[var(--pos-text-muted)]"
              }`}
          >
            <Upload size={28} className="text-[var(--pos-text-muted)]" />
            <p className="text-sm font-semibold text-[var(--pos-text)]">
              Drag & drop a Toast menu export CSV here, or click to browse
            </p>
            <p className="text-xs text-[var(--pos-text-muted)]">Nothing is written to the database until you confirm.</p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              data-testid="toast-import-file-input"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
              }}
            />
            {loading && <p className="text-xs text-[var(--pos-warning)]">Parsing...</p>}
          </div>
        )}

        {step === "preview" && (
          <>
            {warnings.length > 0 && (
              <div data-testid="toast-import-warnings" className="mb-3 rounded-lg border border-amber-800 bg-amber-950/40 p-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--pos-warning)]">
                  {warnings.length} row{warnings.length === 1 ? "" : "s"} needed attention
                </p>
                <ul className="max-h-24 space-y-0.5 overflow-y-auto text-xs text-[var(--pos-warning)]">
                  {warnings.map((w, i) => (
                    <li key={i}>{w.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {previewItems.length === 0 ? (
              <p className="py-8 text-center text-sm text-[var(--pos-text-muted)]">
                No items found in this file.
              </p>
            ) : (
              <div className="mb-4 flex-1 overflow-y-auto rounded-lg border border-[var(--pos-surface-border)]">
                <table data-testid="toast-import-preview-table" className="w-full text-sm">
                  <thead className="sticky top-0 bg-[var(--pos-surface)] text-left text-xs uppercase tracking-wide text-[var(--pos-text-muted)]">
                    <tr>
                      <th className="px-3 py-2">Category</th>
                      <th className="px-3 py-2">Item</th>
                      <th className="px-3 py-2">Pour Sizes / Variants</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewItems.map((item, i) => (
                      <tr key={i} data-testid={`toast-import-row-${i}`} className="border-t border-[var(--pos-surface-border)]">
                        <td className="px-3 py-2 align-top">
                          <select
                            data-testid={`toast-import-category-${i}`}
                            value={item.category}
                            onChange={(e) => handleCategoryOverride(i, e.target.value as ItemCategory)}
                            className="rounded border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-2 py-1 text-xs text-[var(--pos-text)]"
                          >
                            {CATEGORY_OPTIONS.map((c) => (
                              <option key={c} value={c}>
                                {CATEGORY_LABELS[c]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2 align-top text-[var(--pos-text)]">
                          {item.name}
                          {item.requiresTapAssignment && (
                            <span className="ml-2 rounded bg-[var(--pos-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--pos-text-muted)]">
                              needs tap
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 align-top text-[var(--pos-text-muted)]">
                          {item.variants.map((v) => `${v.name} — $${v.price.toFixed(2)}`).join(", ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={reset}
                className="rounded-lg border border-[var(--pos-surface-border)] px-4 py-3 text-sm font-semibold text-[var(--pos-text)]"
              >
                Choose a different file
              </button>
              <button
                type="button"
                data-testid="toast-import-confirm"
                disabled={loading || previewItems.length === 0}
                onClick={handleConfirmImport}
                className="flex-1 rounded-lg bg-[var(--pos-accent)] py-3 font-bold text-[var(--pos-accent-contrast)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loading
                  ? "Importing..."
                  : `Confirm & Import ${previewItems.length} Item${previewItems.length === 1 ? "" : "s"}`}
              </button>
            </div>
          </>
        )}

        {step === "done" && result && (
          <div className="py-6 text-center" data-testid="toast-import-done">
            <p className="mb-2 text-lg font-bold text-[var(--pos-success)]">Import complete</p>
            <p className="mb-4 text-sm text-[var(--pos-text-muted)]">
              Created/updated {result.itemCount} item{result.itemCount === 1 ? "" : "s"} ({result.variantCount}{" "}
              variant{result.variantCount === 1 ? "" : "s"}).
            </p>
            {tapAssignmentCount > 0 && (
              <p className="mb-4 text-sm text-[var(--pos-warning)]">
                {tapAssignmentCount} item{tapAssignmentCount === 1 ? "" : "s"} still need{tapAssignmentCount === 1 ? "s" : ""} a
                tap assigned before they can be poured — do that from the Taps screen.
              </p>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="w-full rounded-lg bg-[var(--pos-accent)] py-3 font-bold text-[var(--pos-accent-contrast)]"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
    </>
  );
}
