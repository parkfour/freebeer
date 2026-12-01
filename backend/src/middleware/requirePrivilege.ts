// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Request, Response, NextFunction } from "express";
import { MemoryStore, type Options } from "express-rate-limit";
import {
  verifyPrivilegedAction,
  logPrivilegedAction,
  InvalidCredentialsError,
  InsufficientPrivilegeError,
} from "../staff/privilegeService.js";
import { backupBeforeRiskyAction } from "../backup/index.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by requirePrivilege() on a successful step-up check — the staff member who just authenticated for this one action. */
      staffUser?: { id: string; username: string };
    }
  }
}

export interface RequirePrivilegeOptions {
  /** A short label for the PrivilegedActionLog row — defaults to the privilege key itself. */
  action?: string;
  /** e.g. "Tab", "PaymentTransaction" — what targetId (below) refers to, for the audit log. */
  targetType?: string;
  /** The req.params key holding the id of the thing this action targets (e.g. "id" for /tabs/:id/close), logged alongside targetType. */
  targetIdParam?: string;
}

/**
 * Step-up authentication middleware, mirroring staffNetworkOnly.ts's
 * shape ((req,res,next), res.status(...).json({error}) + return on
 * failure, bare next() on success) but as a factory, since a privilege
 * check is inherently parameterized per route — unlike staffNetworkOnly,
 * which is the same check everywhere.
 *
 * Reads `staffUsername`/`staffPassword` from the request body (alongside
 * whatever other fields that route needs) and requires a FRESH,
 * FULL credential check on every single call — there is deliberately no
 * session or elevated-capability window here at all; see project design
 * notes on why that was explicitly rejected. Every attempt is logged to
 * PrivilegedActionLog: a success, or a known user's failed attempt
 * (wrong privilege); a wrong username/password never gets a log row,
 * since there is no valid staff member to attach one to (deliberately —
 * this service never reveals whether a username exists).
 */
// Password-guessing throttle, shared by every requirePrivilege route and
// keyed by client IP. Only failed credential checks count, so a busy bar's
// normal step-ups never use up the allowance. Exported so tests can reset it.
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
export const credentialFailureStore = new MemoryStore();
credentialFailureStore.init({ windowMs: FAILURE_WINDOW_MS } as Options);

export function requirePrivilege(privilegeKey: string, options: RequirePrivilegeOptions = {}) {
  const action = options.action ?? privilegeKey;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { staffUsername, staffPassword } = (req.body ?? {}) as { staffUsername?: unknown; staffPassword?: unknown };

    if (typeof staffUsername !== "string" || !staffUsername || typeof staffPassword !== "string" || !staffPassword) {
      res.status(401).json({ error: "This action requires staffUsername and staffPassword in the request body." });
      return;
    }

    const clientKey = req.ip ?? "unknown";
    if (((await credentialFailureStore.get(clientKey))?.totalHits ?? 0) >= MAX_FAILURES) {
      res.status(429).json({ error: "Too many failed sign-in attempts. Please wait 15 minutes and try again." });
      return;
    }

    const rawTargetId = options.targetIdParam ? req.params[options.targetIdParam] : undefined;
    const targetId = Array.isArray(rawTargetId) ? rawTargetId[0] : rawTargetId;

    try {
      const staffUser = await verifyPrivilegedAction(staffUsername, staffPassword, privilegeKey);
      await logPrivilegedAction({
        staffUserId: staffUser.id,
        privilegeKey,
        action,
        targetType: options.targetType,
        targetId,
        success: true,
      });
      // A real safety net before whatever this privileged action is about
      // to do — only after a genuine successful auth check (never on a
      // failed/spammed attempt), and never blocking the action itself if
      // the backup fails. See backupBeforeRiskyAction's own doc comment.
      await backupBeforeRiskyAction(privilegeKey);
      req.staffUser = { id: staffUser.id, username: staffUser.username };
      next();
    } catch (err) {
      if (err instanceof InsufficientPrivilegeError) {
        await logPrivilegedAction({
          staffUserId: err.staffUserId,
          privilegeKey,
          action,
          targetType: options.targetType,
          targetId,
          success: false,
        });
        res.status(403).json({ error: err.message });
        return;
      }
      if (err instanceof InvalidCredentialsError) {
        await credentialFailureStore.increment(clientKey);
        if (err.staffUserId) {
          await logPrivilegedAction({
            staffUserId: err.staffUserId,
            privilegeKey,
            action,
            targetType: options.targetType,
            targetId,
            success: false,
            detail: { reason: "invalid_credentials", ip: req.ip },
          });
        }
        res.status(401).json({ error: err.message });
        return;
      }
      throw err;
    }
  };
}
