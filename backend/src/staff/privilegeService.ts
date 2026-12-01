// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Prisma, type StaffUser } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { hashPassword, verifyPassword } from "./passwordHashing.js";

/** Bad username, bad password, or an inactive/unknown account — deliberately not distinguished further than that in the error message (don't reveal whether a username exists). Maps to 401. */
export class InvalidCredentialsError extends Error {
  /** Set when the username matched a real account, so the failure can be audited against it. */
  constructor(readonly staffUserId?: string) {
    super("Invalid username or password.");
    this.name = "InvalidCredentialsError";
  }
}

/**
 * Credentials were valid, but this staff member doesn't hold the
 * required privilege. Maps to 403 — distinct from
 * InvalidCredentialsError because the caller (and the audit log) should
 * be able to tell "wrong password" apart from "correct login, not
 * authorized for this." Carries the resolved staffUserId specifically so
 * the requirePrivilege middleware can log this as a failed *attempt* by a
 * known user — unlike InvalidCredentialsError, where there's no valid
 * user to attach a PrivilegedActionLog row to (deliberately: this
 * service never reveals whether a username exists).
 */
export class InsufficientPrivilegeError extends Error {
  constructor(public privilegeKey: string, public staffUserId: string) {
    super(`This action requires the "${privilegeKey}" privilege, which this account does not hold.`);
    this.name = "InsufficientPrivilegeError";
  }
}

/**
 * The core step-up check: verifies a fresh username+password against a
 * specific required privilege, resolved through the staff member's
 * category assignments (v1 has no direct per-user privilege grants — see
 * schema.prisma). Deliberately stateless — no session, no token, nothing
 * cached — every privileged action calls this fresh, by design (see
 * project memory on why an elevated-session window was explicitly
 * rejected). Throws rather than returning a boolean so the two failure
 * modes (bad credentials vs. insufficient privilege) can be told apart by
 * the caller for both HTTP status and audit logging.
 */
let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  dummyHashPromise ??= hashPassword("not-a-real-password");
  return dummyHashPromise;
}

export async function verifyPrivilegedAction(
  username: string,
  password: string,
  requiredPrivilegeKey: string
): Promise<StaffUser> {
  const user = await prisma.staffUser.findUnique({ where: { username } });
  if (!user || !user.active) {
    // Same scrypt cost as a real check, so response time doesn't reveal
    // which usernames exist.
    await verifyPassword(password, await dummyHash());
    throw new InvalidCredentialsError(user?.id);
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    throw new InvalidCredentialsError(user.id);
  }

  const grant = await prisma.staffUserCategory.findFirst({
    where: {
      staffUserId: user.id,
      category: { privileges: { some: { privilege: { key: requiredPrivilegeKey } } } },
    },
  });
  if (!grant) {
    throw new InsufficientPrivilegeError(requiredPrivilegeKey, user.id);
  }

  return user;
}

export interface LogPrivilegedActionInput {
  staffUserId: string;
  privilegeKey: string;
  action: string;
  targetType?: string;
  targetId?: string;
  success: boolean;
  detail?: unknown;
}

/**
 * Writes one row to the append-only PrivilegedActionLog — the only place
 * "who did this" is ever recorded anywhere in this system (routine sales
 * have no identity tracking at all, by design). Called for both a
 * successful privileged action and a known user's failed attempt
 * (insufficient privilege) — never for an unknown-username/wrong-password
 * attempt, since there's no valid staffUserId to attach that to without
 * either violating the FK or fabricating an identity.
 */
export async function logPrivilegedAction(input: LogPrivilegedActionInput): Promise<void> {
  await prisma.privilegedActionLog.create({
    data: {
      staffUserId: input.staffUserId,
      privilegeKey: input.privilegeKey,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      success: input.success,
      detail: (input.detail ?? null) as Prisma.InputJsonValue,
    },
  });
}
