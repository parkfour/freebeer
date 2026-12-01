// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Prisma, type CashDrawerSession } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { getCashDrawerConfig } from "./cashDrawerConfigService.js";
import { kickDrawer } from "../printing/CashDrawerService.js";

export class CashDrawerSessionAlreadyOpenError extends Error {
  constructor() {
    super("A cash drawer session is already open — close it before opening a new one.");
    this.name = "CashDrawerSessionAlreadyOpenError";
  }
}

export class NoOpenCashDrawerSessionError extends Error {
  constructor() {
    super("No cash drawer session is open. Open the till before taking a cash sale or recording a till movement.");
    this.name = "NoOpenCashDrawerSessionError";
  }
}

export class CashDrawerSessionNotFoundError extends Error {
  constructor(public sessionId: string) {
    super(`Cash drawer session ${sessionId} not found.`);
    this.name = "CashDrawerSessionNotFoundError";
  }
}

export class CashDrawerSessionNotOpenError extends Error {
  constructor(public sessionId: string) {
    super(`Cash drawer session ${sessionId} is not open.`);
    this.name = "CashDrawerSessionNotOpenError";
  }
}

// The signed contribution of each event type toward "how much cash should
// be in the drawer" — SALE/PAID_IN add, REFUND/DROP/PAID_OUT subtract.
// NO_SALE never carries an amount (see recordNoSale) so it's absent here
// entirely rather than defaulting to 0 and implying it could be nonzero.
const EVENT_SIGN: Partial<Record<string, 1 | -1>> = {
  SALE: 1,
  PAID_IN: 1,
  REFUND: -1,
  DROP: -1,
  PAID_OUT: -1,
};

/** The venue's one open till, or null if none is open — this app assumes a single shared drawer, not per-staff sessions. */
export async function getCurrentSession(): Promise<CashDrawerSession | null> {
  return prisma.cashDrawerSession.findFirst({ where: { status: "OPEN" } });
}

async function requireOpenSession(sessionId: string) {
  const session = await prisma.cashDrawerSession.findUnique({ where: { id: sessionId } });
  if (!session) throw new CashDrawerSessionNotFoundError(sessionId);
  if (session.status !== "OPEN") throw new CashDrawerSessionNotOpenError(sessionId);
  return session;
}

/**
 * Opens the shared till with a starting float. Rejects if one is already
 * open — checked up front for a fast, friendly error on the common case,
 * and also enforced at the database level by a partial unique index
 * (`cash_drawer_sessions_one_open_idx`, see its migration) so two
 * concurrent opens that both pass the check can't both succeed: the
 * loser's `create` hits the index instead and is translated back into
 * the same `CashDrawerSessionAlreadyOpenError` here rather than leaking
 * a raw Prisma unique-constraint error to the caller.
 */
export async function openSession(startingFloat: number, staffName?: string): Promise<CashDrawerSession> {
  const current = await getCurrentSession();
  if (current) throw new CashDrawerSessionAlreadyOpenError();
  try {
    return await prisma.cashDrawerSession.create({ data: { startingFloat, staffName: staffName || null } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new CashDrawerSessionAlreadyOpenError();
    }
    throw err;
  }
}

/**
 * Closes a till session: sums every event recorded against it into
 * `expectedAmount` (starting float plus every signed movement — see
 * EVENT_SIGN), snapshots it alongside the staff-entered `countedAmount`,
 * and records `overShort` = counted − expected. Snapshotted rather than
 * left to be recomputed later, so a closed session's reconciliation
 * can't silently shift if something touches its events afterward.
 */
export async function closeSession(
  sessionId: string,
  countedAmount: number,
  staffName?: string
): Promise<CashDrawerSession> {
  const session = await requireOpenSession(sessionId);

  // Deliberately no check for AWAITING_TIP (dual-receipt-checkout) tabs
  // here — card-tip settlement is a standalone worklist
  // (SettleCardTipsModal.tsx), independent of the cash till's per-shift
  // open/close cycle, not gated by it (see the doc comment on the
  // frontend's "Settle Card Tips" header-bar action).
  const events = await prisma.cashDrawerEvent.findMany({ where: { sessionId } });
  const movement = events.reduce((sum, e) => sum + (EVENT_SIGN[e.type] ?? 0) * Number(e.amount), 0);
  const expectedAmount = Number(session.startingFloat) + movement;
  const overShort = Math.round((countedAmount - expectedAmount) * 100) / 100;

  return prisma.cashDrawerSession.update({
    where: { id: sessionId },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      closedByName: staffName || null,
      countedAmount,
      expectedAmount,
      overShort,
    },
  });
}

/** Cash moved out of the till into safekeeping (a bank drop) — routine, self-reported, ungated (see schema.prisma's CashDrawerEvent doc comment). */
export async function recordDrop(sessionId: string, amount: number, note?: string, staffName?: string) {
  await requireOpenSession(sessionId);
  return prisma.cashDrawerEvent.create({
    data: { sessionId, type: "DROP", amount, note, staffName: staffName || null },
  });
}

/** Cash added to the till outside a sale (e.g. topping up change) — routine, self-reported, ungated. */
export async function recordPaidIn(sessionId: string, amount: number, note?: string, staffName?: string) {
  await requireOpenSession(sessionId);
  return prisma.cashDrawerEvent.create({
    data: { sessionId, type: "PAID_IN", amount, note, staffName: staffName || null },
  });
}

/** Cash paid out of the till outside a refund (e.g. paying a delivery driver in cash) — the loss-prevention-sensitive counterpart to a drop, gated behind MANAGE_CASH_DRAWER at the route level; carries a real staffUserId from that check, not self-reported. */
export async function recordPaidOut(sessionId: string, amount: number, note: string, staffUserId: string) {
  await requireOpenSession(sessionId);
  return prisma.cashDrawerEvent.create({
    data: { sessionId, type: "PAID_OUT", amount, note, staffUserId },
  });
}

/**
 * Opens the physical drawer with no sale or refund behind it — the
 * classic theft vector, so this is gated behind MANAGE_CASH_DRAWER at
 * the route level and carries a real staffUserId, not self-reported.
 * Never carries a dollar amount (a no-sale open has no cash impact by
 * definition); it still gets its own CashDrawerEvent row purely as an
 * audit trail of when/who/why the drawer was popped outside a sale.
 */
export async function recordNoSale(sessionId: string, note: string, staffUserId: string) {
  await requireOpenSession(sessionId);
  const config = await getCashDrawerConfig();
  await kickDrawer(config);
  return prisma.cashDrawerEvent.create({
    data: { sessionId, type: "NO_SALE", amount: new Prisma.Decimal(0), note, staffUserId },
  });
}
