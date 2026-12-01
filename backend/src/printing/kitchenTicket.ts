// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { initPrinter, alignCenter, alignLeft, boldOn, boldOff, textLine, cutPaper } from "./escpos.js";
import { sendBufferToPrinter, type PrinterSocketConnector } from "./PrinterSocketClient.js";

export interface KitchenTicketData {
  itemName: string;
  variantName: string;
  tableLabel: string;
  createdAt: Date;
}

export interface KitchenTicketPrintResult {
  printed: boolean;
  error?: string;
}

/** No price/payment info — a kitchen ticket is a prep instruction, not a receipt. */
export function buildKitchenTicketBuffer(ticket: KitchenTicketData): Buffer {
  const chunks: Buffer[] = [];
  chunks.push(initPrinter());
  chunks.push(alignCenter());
  chunks.push(boldOn());
  chunks.push(textLine(ticket.tableLabel));
  chunks.push(boldOff());
  chunks.push(textLine(ticket.createdAt.toLocaleTimeString()));
  chunks.push(alignLeft());
  chunks.push(textLine(""));
  chunks.push(boldOn());
  chunks.push(textLine(`${ticket.itemName} - ${ticket.variantName}`));
  chunks.push(boldOff());
  chunks.push(textLine(""));
  chunks.push(textLine(""));
  chunks.push(cutPaper());
  return Buffer.concat(chunks);
}

/**
 * Fire-and-forget, same tolerance pattern as CashDrawerService.kickDrawer:
 * a kitchen ticket is time-sensitive (a food order queued for a retry an
 * hour later is useless), so a failed print is caught and reported, never
 * thrown into addOrderItemsToTab's caller — and deliberately not queued
 * to the PrintJob table the way a receipt is, since there's nothing
 * useful to retry once the moment has passed.
 */
export async function printKitchenTicket(
  printerIp: string,
  ticket: KitchenTicketData,
  options: { port?: number; timeoutMs?: number; connect?: PrinterSocketConnector } = {}
): Promise<KitchenTicketPrintResult> {
  const buffer = buildKitchenTicketBuffer(ticket);
  try {
    await sendBufferToPrinter(printerIp, buffer, options);
    return { printed: true };
  } catch (err) {
    return { printed: false, error: (err as Error).message };
  }
}
