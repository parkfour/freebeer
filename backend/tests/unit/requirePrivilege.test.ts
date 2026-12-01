// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { requirePrivilege, credentialFailureStore } from "../../src/middleware/requirePrivilege.js";
import {
  verifyPrivilegedAction,
  logPrivilegedAction,
  InvalidCredentialsError,
  InsufficientPrivilegeError,
} from "../../src/staff/privilegeService.js";
import { backupBeforeRiskyAction } from "../../src/backup/index.js";

vi.mock("../../src/staff/privilegeService.js", async () => {
  const actual = await vi.importActual<typeof import("../../src/staff/privilegeService.js")>(
    "../../src/staff/privilegeService.js"
  );
  return {
    ...actual,
    verifyPrivilegedAction: vi.fn(),
    logPrivilegedAction: vi.fn(),
  };
});

// Isolated from BackupService.test.ts/adminBackup.test.ts's real-runner
// concerns entirely — this only needs to prove requirePrivilege() calls
// the hook at the right moment, not that the hook itself backs up
// correctly (that's backupBeforeRiskyAction's own responsibility/tests).
vi.mock("../../src/backup/index.js", async () => {
  const actual = await vi.importActual<typeof import("../../src/backup/index.js")>("../../src/backup/index.js");
  return { ...actual, backupBeforeRiskyAction: vi.fn() };
});

async function callMiddleware(
  privilegeKey: string,
  body: unknown,
  params: Record<string, string> = {},
  options?: Parameters<typeof requirePrivilege>[1]
) {
  const req = { body, params } as unknown as Request;
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const res = { status } as unknown as Response;
  const next = vi.fn() as NextFunction;

  const middleware = requirePrivilege(privilegeKey, options);
  await middleware(req, res, next);
  return { req, status, json, next };
}

beforeEach(async () => {
  vi.clearAllMocks();
  await credentialFailureStore.resetAll();
});

describe("requirePrivilege", () => {
  it("rejects with 401 when staffUsername/staffPassword are missing from the body, without calling verifyPrivilegedAction", async () => {
    const { status, json, next } = await callMiddleware("VOID_TAB", {});

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringMatching(/staffUsername/) }));
    expect(next).not.toHaveBeenCalled();
    expect(verifyPrivilegedAction).not.toHaveBeenCalled();
  });

  it("rejects with 401 when only one of the two credential fields is present", async () => {
    const { status, next } = await callMiddleware("VOID_TAB", { staffUsername: "alice" });
    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("calls next() and attaches req.staffUser on success, and logs a success row", async () => {
    vi.mocked(verifyPrivilegedAction).mockResolvedValue({ id: "user-1", username: "alice" } as any);

    const { req, next, status } = await callMiddleware(
      "VOID_TAB",
      { staffUsername: "alice", staffPassword: "secret" },
      { id: "tab-1" },
      { targetType: "Tab", targetIdParam: "id" }
    );

    expect(verifyPrivilegedAction).toHaveBeenCalledWith("alice", "secret", "VOID_TAB");
    expect(next).toHaveBeenCalledOnce();
    expect(status).not.toHaveBeenCalled();
    expect(req.staffUser).toEqual({ id: "user-1", username: "alice" });
    expect(logPrivilegedAction).toHaveBeenCalledWith(
      expect.objectContaining({ staffUserId: "user-1", privilegeKey: "VOID_TAB", targetType: "Tab", targetId: "tab-1", success: true })
    );
  });

  it("takes a pre-action backup on a successful privileged action, labeled with the privilege key", async () => {
    vi.mocked(verifyPrivilegedAction).mockResolvedValue({ id: "user-1", username: "alice" } as any);

    await callMiddleware("REFUND", { staffUsername: "alice", staffPassword: "secret" });

    expect(backupBeforeRiskyAction).toHaveBeenCalledWith("REFUND");
    expect(backupBeforeRiskyAction).toHaveBeenCalledOnce();
  });

  it("does NOT take a backup when credentials are missing, invalid, or lack the privilege", async () => {
    await callMiddleware("VOID_TAB", {}); // missing credentials
    expect(backupBeforeRiskyAction).not.toHaveBeenCalled();

    vi.mocked(verifyPrivilegedAction).mockRejectedValue(new InvalidCredentialsError());
    await callMiddleware("VOID_TAB", { staffUsername: "alice", staffPassword: "wrong" });
    expect(backupBeforeRiskyAction).not.toHaveBeenCalled();

    vi.mocked(verifyPrivilegedAction).mockRejectedValue(new InsufficientPrivilegeError("VOID_TAB", "user-1"));
    await callMiddleware("VOID_TAB", { staffUsername: "bob", staffPassword: "secret" });
    expect(backupBeforeRiskyAction).not.toHaveBeenCalled();
  });

  it("returns 401 (not 403) and does NOT log when the username matches no account", async () => {
    vi.mocked(verifyPrivilegedAction).mockRejectedValue(new InvalidCredentialsError());

    const { status, json, next } = await callMiddleware("VOID_TAB", { staffUsername: "alice", staffPassword: "wrong" });

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(String) }));
    expect(next).not.toHaveBeenCalled();
    expect(logPrivilegedAction).not.toHaveBeenCalled();
  });

  it("logs a wrong password against the real account it was tried on", async () => {
    vi.mocked(verifyPrivilegedAction).mockRejectedValue(new InvalidCredentialsError("user-1"));

    const { status } = await callMiddleware("VOID_TAB", { staffUsername: "alice", staffPassword: "wrong" });

    expect(status).toHaveBeenCalledWith(401);
    expect(logPrivilegedAction).toHaveBeenCalledWith(
      expect.objectContaining({ staffUserId: "user-1", privilegeKey: "VOID_TAB", success: false, detail: expect.objectContaining({ reason: "invalid_credentials" }) })
    );
  });

  it("refuses with 429, without checking the password, after 10 failed attempts from one client", async () => {
    vi.mocked(verifyPrivilegedAction).mockRejectedValue(new InvalidCredentialsError());
    for (let i = 0; i < 10; i++) {
      const { status } = await callMiddleware("VOID_TAB", { staffUsername: "alice", staffPassword: `guess-${i}` });
      expect(status).toHaveBeenCalledWith(401);
    }
    vi.mocked(verifyPrivilegedAction).mockClear();

    const { status } = await callMiddleware("VOID_TAB", { staffUsername: "alice", staffPassword: "the-real-one" });

    expect(status).toHaveBeenCalledWith(429);
    expect(verifyPrivilegedAction).not.toHaveBeenCalled();
  });

  it("never counts successful step-ups toward the failure limit", async () => {
    vi.mocked(verifyPrivilegedAction).mockResolvedValue({ id: "user-1", username: "alice" } as any);
    for (let i = 0; i < 15; i++) {
      const { next } = await callMiddleware("VOID_TAB", { staffUsername: "alice", staffPassword: "secret" });
      expect(next).toHaveBeenCalled();
    }
  });

  it("returns 403 and logs a failed attempt when the staff member lacks the privilege", async () => {
    vi.mocked(verifyPrivilegedAction).mockRejectedValue(new InsufficientPrivilegeError("VOID_TAB", "user-1"));

    const { status, json, next } = await callMiddleware(
      "VOID_TAB",
      { staffUsername: "bob", staffPassword: "secret" },
      { id: "tab-1" },
      { targetType: "Tab", targetIdParam: "id" }
    );

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(String) }));
    expect(next).not.toHaveBeenCalled();
    expect(logPrivilegedAction).toHaveBeenCalledWith(
      expect.objectContaining({ staffUserId: "user-1", privilegeKey: "VOID_TAB", targetType: "Tab", targetId: "tab-1", success: false })
    );
  });

  it("uses the privilege key itself as the logged action when no explicit action label is given", async () => {
    vi.mocked(verifyPrivilegedAction).mockResolvedValue({ id: "user-1", username: "alice" } as any);
    await callMiddleware("REFUND", { staffUsername: "alice", staffPassword: "secret" });

    expect(logPrivilegedAction).toHaveBeenCalledWith(expect.objectContaining({ action: "REFUND" }));
  });

  it("rethrows any other unexpected error rather than swallowing it", async () => {
    vi.mocked(verifyPrivilegedAction).mockRejectedValue(new Error("database is on fire"));

    const req = { body: { staffUsername: "alice", staffPassword: "secret" }, params: {} } as unknown as Request;
    const res = { status: vi.fn().mockReturnValue({ json: vi.fn() }) } as unknown as Response;
    const next = vi.fn() as NextFunction;

    await expect(requirePrivilege("VOID_TAB")(req, res, next)).rejects.toThrow("database is on fire");
  });
});
