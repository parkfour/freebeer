// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { requirePrivilege } from "../middleware/requirePrivilege.js";
import { PRIVILEGE_KEYS } from "../staff/privileges.js";
import { emitFloorPlanUpdated } from "../sockets/io.js";

/**
 * Manages bar seats for Floor Plan Setup — mirrors adminTables.ts's
 * shape closely (Seat is deliberately the same kind of small,
 * independent identity as Table, just without a guest-QR token: bars
 * don't offer guest self-order). Same MANAGE_ADMIN_SETTINGS gate, same
 * "venue config, not routine work" reasoning.
 */
export const adminSeatsRouter = Router();

function serializeSeat(seat: { id: string; seatNumber: number; posRow: number | null; posCol: number | null; createdAt: Date }) {
  return { id: seat.id, seatNumber: seat.seatNumber, posRow: seat.posRow, posCol: seat.posCol, createdAt: seat.createdAt };
}

function isValidPosition(posRow: unknown, posCol: unknown): posRow is number {
  return (
    Number.isInteger(posRow) &&
    (posRow as number) >= 0 &&
    Number.isInteger(posCol) &&
    (posCol as number) >= 0
  );
}

adminSeatsRouter.get(
  "/seats",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "list_seats" }),
  async (_req, res) => {
    const seats = await prisma.seat.findMany({ orderBy: { seatNumber: "asc" } });
    res.json(seats.map(serializeSeat));
  }
);

/**
 * Get-or-create: idempotent on seatNumber, same reasoning as
 * adminTables.ts's table create — Floor Plan Setup places a brand-new
 * seat in one call by passing a not-yet-used seatNumber plus position.
 */
adminSeatsRouter.post(
  "/seats",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, { action: "create_seat" }),
  async (req, res) => {
    const { seatNumber, posRow, posCol } = req.body as { seatNumber?: unknown; posRow?: unknown; posCol?: unknown };
    if (!Number.isInteger(seatNumber) || (seatNumber as number) <= 0) {
      return res.status(400).json({ error: "seatNumber must be a positive integer" });
    }
    if ((posRow !== undefined || posCol !== undefined) && !isValidPosition(posRow, posCol)) {
      return res.status(400).json({ error: "posRow/posCol, if provided, must both be non-negative integers." });
    }

    const existing = await prisma.seat.findUnique({ where: { seatNumber: seatNumber as number } });
    if (existing) {
      return res.status(200).json(serializeSeat(existing));
    }

    const seat = await prisma.seat.create({
      data: {
        seatNumber: seatNumber as number,
        posRow: isValidPosition(posRow, posCol) ? (posRow as number) : null,
        posCol: isValidPosition(posRow, posCol) ? (posCol as number) : null,
      },
    });
    if (seat.posRow !== null) emitFloorPlanUpdated();
    res.status(201).json(serializeSeat(seat));
  }
);

/** Floor Plan Setup: place, move, or unplace a seat — same semantics as adminTables.ts's table-position route. */
adminSeatsRouter.patch<{ id: string }>(
  "/seats/:id/position",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, {
    action: "set_seat_position",
    targetType: "Seat",
    targetIdParam: "id",
  }),
  async (req, res) => {
    const { posRow, posCol } = req.body as { posRow?: unknown; posCol?: unknown };
    const unplacing = posRow === null && posCol === null;
    if (!unplacing && !isValidPosition(posRow, posCol)) {
      return res.status(400).json({ error: "posRow/posCol must both be non-negative integers, or both null to unplace." });
    }

    try {
      const seat = await prisma.seat.update({
        where: { id: req.params.id },
        data: { posRow: posRow as number | null, posCol: posCol as number | null },
      });
      emitFloorPlanUpdated();
      res.json(serializeSeat(seat));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
        return res.status(404).json({ error: "Unknown seat." });
      }
      throw err;
    }
  }
);

/**
 * Removes a seat entirely (unlike a table, a seat has no separate
 * guest-QR identity worth preserving once it's off the map — Floor
 * Plan Setup's "remove" action deletes it outright rather than just
 * unplacing it).
 */
adminSeatsRouter.delete<{ id: string }>(
  "/seats/:id",
  requirePrivilege(PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, {
    action: "delete_seat",
    targetType: "Seat",
    targetIdParam: "id",
  }),
  async (req, res) => {
    try {
      await prisma.seat.delete({ where: { id: req.params.id } });
      emitFloorPlanUpdated();
      res.status(204).end();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025") {
        return res.status(404).json({ error: "Unknown seat." });
      }
      throw err;
    }
  }
);
