// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState, type FormEvent, type ReactNode } from "react";
import { X } from "lucide-react";

export interface StaffCredentials {
  staffUsername: string;
  staffPassword: string;
}

/** Thrown to the caller of requestAction() when staff dismisses the modal instead of confirming — distinct from a failed attempt, so callers can ignore it silently rather than surfacing an error. */
export class ActionCancelledError extends Error {
  constructor() {
    super("Cancelled by staff.");
    this.name = "ActionCancelledError";
  }
}

interface PendingAction {
  label: string;
  run: (creds: StaffCredentials) => Promise<void>;
  resolve: () => void;
  reject: (err: unknown) => void;
}

/**
 * Step-up (re-)authentication, shared by every privileged action (void,
 * refund, admin settings, restore) rather than each screen rolling its
 * own login form. Deliberately asks for a completely fresh
 * username+password every time it's invoked — there is no session or
 * elevated-capability window anywhere in this system (see backend
 * requirePrivilege.ts and the project design notes on why that was
 * explicitly rejected), and this hook mirrors that: closing the modal
 * discards whatever was typed, and the next privileged action opens a
 * blank form again.
 *
 * Usage: const { requestAction, modal } = usePrivilegedAction(); render
 * {modal} once near the root of the screen, then call
 * `await requestAction("Void tab", (creds) => api.voidTab(tab.id, creds))`
 * from an event handler. The promise resolves once `run` succeeds and the
 * modal has closed itself; it rejects with ActionCancelledError if staff
 * dismisses the modal, or with whatever `run` itself threw (401/403
 * responses surface via their distinct backend error messages, rendered
 * inline so staff can correct and retry without losing the pending
 * action).
 */
export function usePrivilegedAction() {
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function requestAction(label: string, run: (creds: StaffCredentials) => Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      setUsername("");
      setPassword("");
      setError(null);
      setSubmitting(false);
      setPending({ label, run, resolve, reject });
    });
  }

  function cancel() {
    if (pending) pending.reject(new ActionCancelledError());
    setPending(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pending) return;
    setSubmitting(true);
    setError(null);
    try {
      await pending.run({ staffUsername: username, staffPassword: password });
      pending.resolve();
      setPending(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "This action could not be completed.");
      setSubmitting(false);
    }
  }

  const modal: ReactNode = pending ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={pending.label}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
      onClick={cancel}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)]
          bg-[var(--pos-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-bold text-[var(--pos-text)]">{pending.label}</h2>
          <button type="button" onClick={cancel} aria-label="Cancel">
            <X size={20} className="text-[var(--pos-text-muted)]" />
          </button>
        </div>
        <p className="mb-4 text-xs text-[var(--pos-text-muted)]">
          This action requires a manager login, checked fresh right now.
        </p>

        {error && (
          <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
            {error}
          </p>
        )}

        <label className="mb-3 block text-xs font-semibold text-[var(--pos-text-muted)]">
          Username
          <input
            type="text"
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
              bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
          />
        </label>
        <label className="mb-5 block text-xs font-semibold text-[var(--pos-text-muted)]">
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)]
              bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]"
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={cancel}
            className="rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] py-2 text-sm
              font-semibold text-[var(--pos-text)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !username || !password}
            className="rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] py-2 text-sm font-bold
              text-[var(--pos-accent-contrast)] disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {submitting ? "Checking..." : "Confirm"}
          </button>
        </div>
      </form>
    </div>
  ) : null;

  return { requestAction, modal };
}
