// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/privileges.js";
import { emitFloorPlanUpdated } from "../sockets/io.js";
import { generateQrToken } from "../services/venueFeatureFlagsService.js";

/**
 * Manages the guest-QR identity of each physical table — see the comment
 * on the Table model for why this exists as its own thing rather than
 * just using tableNumber directly in the guest API: a small sequential
 * number is trivially guessable, an opaque token isn't. This is venue
 * setup/config, the same category of action as Manager Settings (a
 * disruptive, shared-config change, not a routine operation), so it's
 * gated by the same MANAGE_ADMIN_SETTINGS privilege rather than a new one.
 */
export const adminTablesRouter = Router();

function serializeTable(table: {
  id: string;
  tableNumber: number;
  qrToken: string;
  posRow: number | null;
  posCol: number | null;
  createdAt: Date;
}) {
  return {
    id: table.id,
    tableNumber: table.tableNumber,
    qrToken: table.qrToken,
    posRow: table.posRow,
    posCol: table.posCol,
    createdAt: table.createdAt,
  };
}

function isValidPosition(posRow: unknown, posCol: unknown): posRow is number {
  return (
    Number.isInteger(posRow) &&
    (posRow as number) >= 0 &&
    Number.isInteger(posCol) &&
    (posCol as number) >= 0
  );
}

adminTablesRouter.get(
  "/tables",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "list_tables" }),
  async (_req, res) => {
    const tables = await prisma.table.findMany({ orderBy: { tableNumber: "asc" } });
    res.json(tables.map(serializeTable));
  }
);

/**
 * Get-or-create: idempotent on tableNumber, so re-running the QR-code
 * print script for the same table count doesn't error on tables that
 * already have a token — it just returns the existing one unchanged.
 * Only a genuinely new tableNumber gets a freshly generated token.
 */
adminTablesRouter.post(
  "/tables",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "create_table" }),
  async (req, res) => {
    const { tableNumber, posRow, posCol } = req.body as { tableNumber?: unknown; posRow?: unknown; posCol?: unknown };
    if (!Number.isInteger(tableNumber) || (tableNumber as number) <= 0) {
      return res.status(400).json({ error: "tableNumber must be a positive integer" });
    }
    // Position is optional (the QR-sticker print script never sends it),
    // but if given at all, both coordinates must be valid — Floor Plan
    // Setup uses this to place a brand-new table in one call.
    if ((posRow !== undefined || posCol !== undefined) && !isValidPosition(posRow, posCol)) {
      return res.status(400).json({ error: "posRow/posCol, if provided, must both be non-negative integers." });
    }

    const existing = await prisma.table.findUnique({ where: { tableNumber: tableNumber as number } });
    if (existing) {
      return res.status(200).json(serializeTable(existing));
    }

    const table = await prisma.table.create({
      data: {
        tableNumber: tableNumber as number,
        qrToken: generateQrToken(),
        posRow: isValidPosition(posRow, posCol) ? (posRow as number) : null,
        posCol: isValidPosition(posRow, posCol) ? (posCol as number) : null,
      },
    });
    if (table.posRow !== null) emitFloorPlanUpdated();
    res.status(201).json(serializeTable(table));
  }
);

const MAX_QR_TABLES = 200;

/**
 * Manager Settings -> Venue Layout -> table QR codes: makes sure tables 1
 * to tableCount exist (creating any missing, same get-or-create as above,
 * so already-printed stickers keep working) and returns those tables with
 * their QR tokens, for the browser to print. POST rather than GET because
 * tokens are only for privileged staff (see routes/tables.ts), and
 * requirePrivilege reads credentials from the body.
 */
adminTablesRouter.post(
  "/tables/qr-codes",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "print_table_qr_codes" }),
  async (req, res) => {
    const { tableCount } = req.body as { tableCount?: unknown };
    if (!Number.isInteger(tableCount) || (tableCount as number) < 1 || (tableCount as number) > MAX_QR_TABLES) {
      return res.status(400).json({ error: `tableCount must be a whole number from 1 to ${MAX_QR_TABLES}.` });
    }
    const existing = new Set((await prisma.table.findMany({ select: { tableNumber: true } })).map((t) => t.tableNumber));
    const missing = Array.from({ length: tableCount as number }, (_, i) => i + 1).filter((n) => !existing.has(n));
    if (missing.length) {
      await prisma.table.createMany({ data: missing.map((tableNumber) => ({ tableNumber, qrToken: generateQrToken() })), skipDuplicates: true });
    }
    const tables = await prisma.table.findMany({ where: { tableNumber: { lte: tableCount as number } }, orderBy: { tableNumber: "asc" } });
    res.json(tables.map(serializeTable));
  }
);

/**
 * Issues a fresh token for a table whose printed QR code sticker was
 * lost, damaged, or otherwise needs replacing — invalidates the old one
 * immediately (it's a unique column swap, not a second valid token).
 */
adminTablesRouter.post<{ id: string }>(
  "/tables/:id/regenerate-token",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, {
    action: "regenerate_table_token",
    targetType: "Table",
    targetIdParam: "id",
  }),
  async (req, res) => {
    try {
      const table = await prisma.table.update({
        where: { id: req.params.id },
        data: { qrToken: generateQrToken() },
      });
      res.json(serializeTable(table));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
        return res.status(404).json({ error: "Unknown table." });
      }
      throw err;
    }
  }
);

/**
 * Floor Plan Setup: place, move, or unplace a table on the map.
 * posRow/posCol must both be non-negative integers to place/move, or
 * both null to unplace (falls back to the flat table list wherever a
 * venue hasn't finished configuring its map).
 */
adminTablesRouter.patch<{ id: string }>(
  "/tables/:id/position",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, {
    action: "set_table_position",
    targetType: "Table",
    targetIdParam: "id",
  }),
  async (req, res) => {
    const { posRow, posCol } = req.body as { posRow?: unknown; posCol?: unknown };
    const unplacing = posRow === null && posCol === null;
    if (!unplacing && !isValidPosition(posRow, posCol)) {
      return res.status(400).json({ error: "posRow/posCol must both be non-negative integers, or both null to unplace." });
    }

    try {
      const table = await prisma.table.update({
        where: { id: req.params.id },
        data: { posRow: posRow as number | null, posCol: posCol as number | null },
      });
      emitFloorPlanUpdated();
      res.json(serializeTable(table));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
        return res.status(404).json({ error: "Unknown table." });
      }
      throw err;
    }
  }
);
