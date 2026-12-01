// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The canonical set of privileges — a single source of truth referenced
 * both by the bootstrap (which seeds these as real `Privilege` rows) and
 * every `requirePrivilege(PRIVILEGE_KEYS.X)` call site, so a typo in a
 * privilege key is a compile error instead of a silently-never-matching
 * string. Each one corresponds to a real gated code path; these are not
 * something an operator creates through the UI, only assigns to
 * categories.
 */
export const PRIVILEGE_KEYS = {
  VOID_TAB: "VOID_TAB",
  REFUND: "REFUND",
  MANAGE_ADMIN_SETTINGS: "MANAGE_ADMIN_SETTINGS",
  DB_RESTORE: "DB_RESTORE",
  MANAGE_PRIVILEGES: "MANAGE_PRIVILEGES",
  CHARGE_LATE_TIP: "CHARGE_LATE_TIP",
  MANAGE_MENU_IMPORT: "MANAGE_MENU_IMPORT",
  MANAGE_CASH_DRAWER: "MANAGE_CASH_DRAWER",
  VIEW_REPORTS: "VIEW_REPORTS",
  MANAGE_PAYMENTS: "MANAGE_PAYMENTS",
} as const;

export type PrivilegeKey = (typeof PRIVILEGE_KEYS)[keyof typeof PRIVILEGE_KEYS];

export const PRIVILEGE_DESCRIPTIONS: Record<PrivilegeKey, string> = {
  VOID_TAB: "Close a tab without payment (a mistake correction), optionally restoring any tap volume it deducted.",
  REFUND: "Reverse a captured payment transaction.",
  MANAGE_ADMIN_SETTINGS:
    "Change venue-wide configuration: theme/layout, table QR provisioning, operating-mode toggles, and automatic pricing rules.",
  DB_RESTORE: "Restore the database from a local backup file — a destructive, whole-database operation.",
  MANAGE_PRIVILEGES:
    "Create/edit privilege categories, assign privileges to them, and assign staff to categories — administering this system is itself privileged, to prevent privilege escalation.",
  CHARGE_LATE_TIP:
    "Charge a guest's saved card again to add a tip after their tab already closed — only possible if the guest consented to saving the card at checkout.",
  MANAGE_MENU_IMPORT: "Commit a parsed menu import (Toast CSV or similar) to the live item catalog.",
  MANAGE_CASH_DRAWER:
    "Configure cash drawer hardware, and record a no-sale open or a paid-out — the two till movements with no sale or refund behind them.",
  VIEW_REPORTS: "View sales, item, and cash-reconciliation reports.",
  MANAGE_PAYMENTS:
    "Connect the card processor and change its keys — which decides whose bank account card payments are paid into.",
};
