// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from "react";
import { X } from "lucide-react";
import { usePrivilegedAction, type StaffCredentials } from "../components/PrivilegedActionModal";
import { api } from "../lib/api";
import type { StaffAccount, StaffOverview } from "../types";

// Plain names for the privilege keys (backend staff/privileges.ts); the
// backend's longer description shows on hover.
const PRIVILEGE_NAMES: Record<string, string> = {
  VOID_TAB: "Void tabs",
  REFUND: "Refund payments",
  CHARGE_LATE_TIP: "Add a tip after close",
  MANAGE_CASH_DRAWER: "Cash drawer: no-sale, paid-out, set-up",
  VIEW_REPORTS: "See reports",
  MANAGE_ADMIN_SETTINGS: "Change Manager Settings",
  MANAGE_MENU_IMPORT: "Import a menu",
  MANAGE_PAYMENTS: "Connect card payments",
  MANAGE_PRIVILEGES: "Manage staff",
  DB_RESTORE: "Restore a backup",
};

const inputClass =
  "rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] bg-[var(--pos-bg)] px-3 py-2 text-sm text-[var(--pos-text)]";
const buttonClass =
  "rounded-[var(--pos-radius-control)] border border-[var(--pos-surface-border)] px-3 py-1.5 text-xs font-semibold text-[var(--pos-text)] disabled:opacity-40";
const primaryClass =
  "rounded-[var(--pos-radius-control)] bg-[var(--pos-accent)] px-4 py-2 text-sm font-bold text-[var(--pos-accent-contrast)] disabled:opacity-40";
const cardClass = "rounded-[var(--pos-radius)] border border-[var(--pos-surface-border)] p-3";

/**
 * Manager Settings -> Staff: who can do the things that need a password
 * (voids, refunds, reports, settings), and their roles. Ringing up sales
 * needs no account at all. Every change asks for a password again, like
 * every other privileged action here (no "logged in" session).
 */
export function StaffView() {
  const { requestAction, modal } = usePrivilegedAction();
  const [overview, setOverview] = useState<StaffOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newUser, setNewUser] = useState({ username: "", password: "", roleId: "" });
  const [newRole, setNewRole] = useState("");
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");

  async function step(label: string, action: (creds: StaffCredentials) => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await requestAction(label, action);
      return true;
    } catch (err) {
      if (err instanceof Error && err.message !== "Cancelled by staff.") setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const updateUser = (id: string, change: (u: StaffAccount) => StaffAccount) =>
    setOverview((o) => (o ? { ...o, staffUsers: o.staffUsers.map((u) => (u.id === id ? change(u) : u)) } : o));

  const roleName = (id: string) => overview?.categories.find((c) => c.id === id)?.name ?? "";
  const privilegeName = (key: string) => PRIVILEGE_NAMES[key] ?? key;

  const errorLine = error && (
    <p role="alert" className="mb-3 text-sm text-[var(--pos-danger)]">
      {error}
    </p>
  );

  if (!overview) {
    return (
      <div className="max-w-2xl">
        {modal}
        <h2 className="mb-2 text-lg font-bold text-[var(--pos-text)]">Staff</h2>
        <p className="mb-4 text-sm text-[var(--pos-text-muted)]">
          Bartenders and servers don't need an account: ringing up sales needs no login. Accounts are for the people who void tabs,
          refund, see reports or change settings. Each of those asks for their password every time.
        </p>
        {errorLine}
        <button
          type="button"
          data-testid="staff-load"
          disabled={busy}
          onClick={() => step("Show staff accounts", async (creds) => setOverview(await api.getStaffOverview(creds)))}
          className={primaryClass}
        >
          Show staff accounts
        </button>
      </div>
    );
  }

  const roles = overview.categories;

  return (
    <div className="max-w-3xl">
      {modal}
      <h2 className="mb-4 text-lg font-bold text-[var(--pos-text)]">Staff</h2>
      {errorLine}

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Accounts</p>
      <div className="mb-6 space-y-2">
        {overview.staffUsers.map((u) => (
          <div key={u.id} data-testid={`staff-user-${u.username}`} className={`${cardClass} ${u.active ? "" : "opacity-60"}`}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[var(--pos-text)]">
                {u.username}
                {!u.active && <span className="ml-2 text-xs font-normal text-[var(--pos-text-muted)]">deactivated: can't sign in</span>}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setResettingId(resettingId === u.id ? null : u.id);
                    setResetPassword("");
                  }}
                  className={buttonClass}
                >
                  New password
                </button>
                <button
                  type="button"
                  data-testid={`staff-toggle-active-${u.username}`}
                  disabled={busy}
                  onClick={() =>
                    step(`${u.active ? "Deactivate" : "Reactivate"} ${u.username}`, async (creds) => {
                      const updated = await api.updateStaffAccount(u.id, { active: !u.active }, creds);
                      updateUser(u.id, (old) => ({ ...old, active: updated.active }));
                    })
                  }
                  className={`${buttonClass} ${u.active ? "text-[var(--pos-danger)]" : ""}`}
                >
                  {u.active ? "Deactivate" : "Reactivate"}
                </button>
              </div>
            </div>

            {resettingId === u.id && (
              <div className="mb-2 flex gap-2">
                <input
                  type="password"
                  autoComplete="new-password"
                  aria-label={`New password for ${u.username}`}
                  placeholder="At least 8 characters"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  className={`${inputClass} flex-1`}
                />
                <button
                  type="button"
                  disabled={busy || resetPassword.length < 8}
                  onClick={async () => {
                    const ok = await step(`Set a new password for ${u.username}`, async (creds) => {
                      await api.updateStaffAccount(u.id, { password: resetPassword }, creds);
                    });
                    if (ok) setResettingId(null);
                  }}
                  className={buttonClass}
                >
                  Save password
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {u.categories.map((c) => (
                <span
                  key={c.id}
                  className="flex items-center gap-1 rounded-full border border-[var(--pos-surface-border)] px-2 py-0.5 text-xs text-[var(--pos-text)]"
                >
                  {c.name}
                  <button
                    type="button"
                    aria-label={`Remove ${c.name} from ${u.username}`}
                    disabled={busy}
                    onClick={() =>
                      step(`Remove ${c.name} from ${u.username}`, async (creds) => {
                        await api.removeStaffRole(u.id, c.id, creds);
                        updateUser(u.id, (old) => ({ ...old, categories: old.categories.filter((x) => x.id !== c.id) }));
                      })
                    }
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
              {u.categories.length === 0 && (
                <span className="text-xs text-[var(--pos-text-muted)]">No role: can't do anything that needs a password</span>
              )}
              <select
                aria-label={`Give ${u.username} a role`}
                value=""
                disabled={busy}
                onChange={(e) => {
                  const roleId = e.target.value;
                  if (!roleId) return;
                  step(`Give ${u.username} the ${roleName(roleId)} role`, async (creds) => {
                    await api.addStaffRole(u.id, roleId, creds);
                    updateUser(u.id, (old) => ({ ...old, categories: [...old.categories, { id: roleId, name: roleName(roleId) }] }));
                  });
                }}
                className={`${inputClass} py-1 text-xs`}
              >
                <option value="">+ role</option>
                {roles
                  .filter((r) => !u.categories.some((c) => c.id === r.id))
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>
        ))}
      </div>

      <p className="mb-2 text-sm font-semibold text-[var(--pos-text)]">Add an account</p>
      <div className={`${cardClass} mb-6 flex flex-wrap gap-2`}>
        <input
          type="text"
          aria-label="New account username"
          data-testid="staff-new-username"
          placeholder="Username"
          autoComplete="off"
          value={newUser.username}
          onChange={(e) => setNewUser((n) => ({ ...n, username: e.target.value }))}
          className={`${inputClass} flex-1`}
        />
        <input
          type="password"
          aria-label="New account password"
          data-testid="staff-new-password"
          placeholder="Password (8+ characters)"
          autoComplete="new-password"
          value={newUser.password}
          onChange={(e) => setNewUser((n) => ({ ...n, password: e.target.value }))}
          className={`${inputClass} flex-1`}
        />
        <select
          aria-label="New account role"
          data-testid="staff-new-role"
          value={newUser.roleId}
          onChange={(e) => setNewUser((n) => ({ ...n, roleId: e.target.value }))}
          className={inputClass}
        >
          <option value="">No role yet</option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="staff-create"
          disabled={busy || !newUser.username.trim() || newUser.password.length < 8}
          onClick={async () => {
            const { username, password, roleId } = newUser;
            const ok = await step(`Add ${username.trim()}`, async (creds) => {
              const created = await api.createStaffAccount(username.trim(), password, creds);
              if (roleId) await api.addStaffRole(created.id, roleId, creds);
              const account: StaffAccount = { ...created, categories: roleId ? [{ id: roleId, name: roleName(roleId) }] : [] };
              setOverview((o) => (o ? { ...o, staffUsers: [...o.staffUsers, account] } : o));
            });
            if (ok) setNewUser({ username: "", password: "", roleId: "" });
          }}
          className={primaryClass}
        >
          Add
        </button>
      </div>

      <p className="mb-1 text-sm font-semibold text-[var(--pos-text)]">Roles</p>
      <p className="mb-2 text-xs text-[var(--pos-text-muted)]">
        What each role may do. Someone with several roles may do everything any of them allows.
      </p>
      <div className="space-y-2">
        {roles.map((role) => (
          <div key={role.id} data-testid={`staff-role-${role.name}`} className={cardClass}>
            <p className="mb-2 font-semibold text-[var(--pos-text)]">{role.name}</p>
            <div className="grid gap-1 sm:grid-cols-2">
              {overview.privileges.map((p) => {
                const has = role.privileges.some((rp) => rp.key === p.key);
                return (
                  <label key={p.key} title={p.description} className="flex items-start gap-2 text-sm text-[var(--pos-text)]">
                    <input
                      type="checkbox"
                      checked={has}
                      disabled={busy}
                      aria-label={`${role.name}: ${privilegeName(p.key)}`}
                      onChange={() =>
                        step(`${has ? "Remove" : "Allow"} "${privilegeName(p.key)}" ${has ? "from" : "for"} ${role.name}`, async (creds) => {
                          if (has) await api.removeRolePrivilege(role.id, p.key, creds);
                          else await api.addRolePrivilege(role.id, p.key, creds);
                          setOverview((o) =>
                            o
                              ? {
                                  ...o,
                                  categories: o.categories.map((c) =>
                                    c.id === role.id
                                      ? { ...c, privileges: has ? c.privileges.filter((x) => x.key !== p.key) : [...c.privileges, p] }
                                      : c
                                  ),
                                }
                              : o
                          );
                        })
                      }
                      className="mt-1"
                    />
                    <span>{privilegeName(p.key)}</span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <input
          type="text"
          aria-label="New role name"
          placeholder="New role, e.g. Manager"
          value={newRole}
          onChange={(e) => setNewRole(e.target.value)}
          className={`${inputClass} flex-1`}
        />
        <button
          type="button"
          data-testid="staff-create-role"
          disabled={busy || !newRole.trim()}
          onClick={async () => {
            const name = newRole.trim();
            const ok = await step(`Add the ${name} role`, async (creds) => {
              const role = await api.createRole(name, creds);
              setOverview((o) => (o ? { ...o, categories: [...o.categories, role] } : o));
            });
            if (ok) setNewRole("");
          }}
          className={buttonClass}
        >
          Add role
        </button>
      </div>
    </div>
  );
}
