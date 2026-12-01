// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { prisma } from "../lib/prisma.js";

export class KitchenTicketNotFoundError extends Error {
  constructor(public ticketId: string) {
    super(`Kitchen ticket ${ticketId} not found.`);
    this.name = "KitchenTicketNotFoundError";
  }
}

export class KitchenTicketNotPendingError extends Error {
  constructor(public ticketId: string) {
    super(`Kitchen ticket ${ticketId} is already DONE.`);
    this.name = "KitchenTicketNotPendingError";
  }
}

const kitchenTicketInclude = {
  orderItem: { include: { variant: { include: { item: true } } } },
  tab: true,
} as const;

/** The kitchen tablet's list: every ticket still awaiting completion. */
export async function listPendingKitchenTickets() {
  return prisma.kitchenTicket.findMany({
    where: { status: "PENDING" },
    include: kitchenTicketInclude,
    orderBy: { createdAt: "asc" },
  });
}

export async function completeKitchenTicket(ticketId: string) {
  const ticket = await prisma.kitchenTicket.findUnique({ where: { id: ticketId } });
  if (!ticket) throw new KitchenTicketNotFoundError(ticketId);
  if (ticket.status !== "PENDING") throw new KitchenTicketNotPendingError(ticketId);

  return prisma.kitchenTicket.update({
    where: { id: ticketId },
    data: { status: "DONE", completedAt: new Date() },
    include: kitchenTicketInclude,
  });
}
