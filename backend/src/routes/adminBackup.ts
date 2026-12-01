// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { getBackupService, InvalidBackupFilenameError, BackupFileNotFoundError } from "../backup/index.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const adminBackupRouter = Router();

/** Local backups available to restore from, newest first. */
adminBackupRouter.get("/backups", async (_req, res) => {
  const backups = await getBackupService().listBackups();
  res.json(backups);
});

/** Triggers an out-of-schedule backup immediately (in addition to the hourly one). */
adminBackupRouter.post("/backups", async (_req, res) => {
  const backup = await getBackupService().runBackupOnce();
  res.status(201).json(backup);
});

/**
 * Restores the database from a named local backup file — a destructive,
 * whole-database operation. Two real security boundaries stack here: the
 * staff network (staffNetworkOnly, applied at the /api/admin mount in
 * app.ts) and now requirePrivilege(DB_RESTORE) — full username+password
 * re-auth, checked fresh at the moment of this specific action, matching
 * every other privileged operation in the system. The `confirm: "RESTORE"`
 * field below is NOT a security control on top of those (an open-source
 * repo can't keep a request-body string secret); it exists only to stop a
 * fat-fingered or scripted accidental call from wiping the database with
 * no intent behind it.
 */
adminBackupRouter.post(
  "/restore",
  requirePrivilege(PRIVILEGE_KEYS.DB_RESTORE, { action: "restore_database" }),
  async (req, res) => {
    const { filename, confirm } = req.body as { filename?: unknown; confirm?: unknown };

    if (confirm !== "RESTORE") {
      return res.status(400).json({
        error: 'This is a destructive operation. Include confirm: "RESTORE" in the request body to proceed.',
      });
    }
    if (typeof filename !== "string" || !filename) {
      return res.status(400).json({ error: "filename is required." });
    }

    try {
      await getBackupService().restoreFromFile(filename);
      res.status(200).json({ restored: filename });
    } catch (err) {
      if (err instanceof InvalidBackupFilenameError) return res.status(400).json({ error: err.message });
      if (err instanceof BackupFileNotFoundError) return res.status(404).json({ error: err.message });
      throw err;
    }
  }
);
