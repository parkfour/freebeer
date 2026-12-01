// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import multer from "multer";
import { parseToastCsv, ToastCsvFormatError, type ParsedItem } from "../services/ToastCsvParserService.js";
import { commitToastImport, ToastImportValidationError } from "../services/toastMenuImportService.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/index.js";

export const menuImportRouter = Router();

// Toast menu exports are a few hundred KB at most — memory storage keeps
// this simple and avoids ever touching disk with an uploaded file.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Only the commit path below is privileged — dry-run/preview never
// touches the database, so it stays reachable without staff credentials.
// Built once and invoked manually (not mounted as route middleware) since
// this router uses one endpoint for both modes; see the route handler.
const requireMenuImportPrivilege = requirePrivilege(PRIVILEGE_KEYS.MANAGE_MENU_IMPORT, {
  action: "commit_menu_import",
});

/**
 * One endpoint, two modes, distinguished by what's in the request rather
 * than a query flag:
 *  - A CSV file upload (multipart `file` field) or a raw `{ csv }` JSON
 *    string is always a dry-run preview — parses and categorizes but
 *    never touches the database.
 *  - A `{ items }` JSON payload (the, possibly manager-edited, preview
 *    array sent back) commits it. Splitting it this way means the
 *    expensive/tolerant CSV parsing only ever happens once, and commit
 *    always operates on the exact structured data the manager reviewed
 *    and approved in the UI — not a re-parse of the original file that
 *    could theoretically drift from what was previewed.
 */
menuImportRouter.post("/toast-csv", upload.single("file"), async (req, res) => {
  const items = (req.body as { items?: unknown } | undefined)?.items;
  if (Array.isArray(items)) {
    // requireMenuImportPrivilege writes its own 401/403 response and
    // never calls next() on failure — only proceed to the actual commit
    // once it does. (It also triggers a real pre-action backup on
    // success, same as every other privileged action — see
    // requirePrivilege.ts.)
    let authorized = false;
    await requireMenuImportPrivilege(req, res, () => {
      authorized = true;
    });
    if (!authorized) return;

    try {
      const result = await commitToastImport(items as ParsedItem[]);
      return res.status(201).json({ dryRun: false, ...result });
    } catch (err) {
      if (err instanceof ToastImportValidationError) return res.status(400).json({ error: err.message });
      throw err;
    }
  }

  const csvText = req.file ? req.file.buffer.toString("utf-8") : (req.body as { csv?: unknown } | undefined)?.csv;
  if (typeof csvText !== "string" || !csvText.trim()) {
    return res.status(400).json({ error: "Provide a CSV file upload, a csv string, or an items array to commit." });
  }

  try {
    const result = parseToastCsv(csvText);
    res.status(200).json({ dryRun: true, ...result });
  } catch (err) {
    if (err instanceof ToastCsvFormatError) return res.status(400).json({ error: err.message });
    throw err;
  }
});
