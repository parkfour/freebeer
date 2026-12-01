// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import { usePrivilegedAction } from "./PrivilegedActionModal";

/**
 * One shared modal for editing a tap's or an item's guest-facing
 * description and staff-only internal notes — mode is whichever of
 * editTapId/editItemId is set (mutually exclusive: opening one always
 * closes the other, see openEditTap/openEditItem). The item branch stays
 * ungated (low-risk text editing, PATCH /api/items/:id is unchanged);
 * the tap branch now needs a step-up login since PATCH /api/taps/:id
 * became privileged alongside tap setup (see routes/taps.ts).
 */
export function EditDescriptionModal() {
  const editTapId = useStore((s) => s.editTapId);
  const editItemId = useStore((s) => s.editItemId);
  const closeEditTap = useStore((s) => s.closeEditTap);
  const closeEditItem = useStore((s) => s.closeEditItem);
  const taps = useStore((s) => s.taps);
  const items = useStore((s) => s.items);
  const updateTapFields = useStore((s) => s.updateTapFields);
  const updateItemFields = useStore((s) => s.updateItemFields);
  const { requestAction, modal: privilegedActionModal } = usePrivilegedAction();

  const tap = editTapId ? taps.find((t) => t.id === editTapId) : undefined;
  const item = editItemId ? items.find((i) => i.id === editItemId) : undefined;
  const target = tap ?? item;

  const [description, setDescription] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDescription(target?.description ?? "");
    setInternalNotes(target?.internalNotes ?? "");
    setError(null);
  }, [target]);

  if (!target) return null;

  const title = tap ? tap.beerName : item!.name;

  function close() {
    closeEditTap();
    closeEditItem();
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      if (tap) {
        await requestAction("Edit tap description", async (creds) => {
          const updated = await api.updateTap(tap.id, { description, internalNotes }, creds);
          updateTapFields(updated);
        });
      } else if (item) {
        const updated = await api.updateItem(item.id, { description, internalNotes });
        updateItemFields(updated);
      }
      close();
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    {privilegedActionModal}
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${title}`}
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4"
      onClick={close}
    >
      <div
        className="w-full max-w-md rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">{title}</h2>
          <button type="button" onClick={close} aria-label="Close">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>

        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">
          Description (guests see this)
        </label>
        <textarea
          data-testid="edit-description-input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          placeholder="Bright and citrusy, brewed with Citra hops..."
          className="mb-3 w-full rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
            bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)]"
        />

        <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[var(--pos-text-muted)]">
          Internal notes (staff only)
        </label>
        <textarea
          data-testid="edit-internal-notes-input"
          value={internalNotes}
          onChange={(e) => setInternalNotes(e.target.value)}
          rows={2}
          placeholder="Watch this keg — pours foamy when cold..."
          className="mb-4 w-full rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
            bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)] placeholder:text-[var(--pos-text-muted)]"
        />

        {error && <p className="mb-3 text-sm text-[var(--pos-danger)]">{error}</p>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={close}
            className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-4 py-2 text-sm
              font-semibold text-[var(--pos-text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="edit-description-save"
            disabled={saving}
            onClick={handleSave}
            className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-4 py-2 text-sm font-bold
              text-[var(--pos-accent-contrast)] disabled:opacity-40"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
    </>
  );
}
