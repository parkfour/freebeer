// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { VenueSettings } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { getPrinterService } from "../printing/index.js";

// The brewery's name and address (receipt header) and the receipt printer's
// address, as the owner sets them in Manager Settings. Each falls back to its
// .env.prod value until saved.

const ID = "global";
let saved: VenueSettings | null = null;

export class InvalidVenueSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidVenueSettingsError";
  }
}

export interface VenueSettingsView {
  breweryName: string;
  breweryAddress: string;
  printerIp: string;
}

export function getVenueSettings(): VenueSettingsView {
  return {
    breweryName: saved?.breweryName ?? process.env.BREWERY_NAME ?? "Freebeer Taproom",
    breweryAddress: saved?.breweryAddress ?? process.env.BREWERY_ADDRESS ?? "",
    printerIp: saved?.printerIp ?? process.env.PRINTER_IP ?? "127.0.0.1",
  };
}

/** Called once at startup, before anything prints. */
export async function loadVenueSettings(): Promise<void> {
  saved = await prisma.venueSettings.findUnique({ where: { id: ID } });
  getPrinterService().setPrinterIp(getVenueSettings().printerIp);
}

// An IPv4 address or a LAN hostname (printer.local).
const HOST = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;

function text(value: unknown, field: string, max: number, required: boolean): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new InvalidVenueSettingsError(`${field} must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new InvalidVenueSettingsError(`${field} can't be empty.`);
  if (trimmed.length > max) throw new InvalidVenueSettingsError(`${field} is too long (${max} characters at most).`);
  return trimmed;
}

export async function updateVenueSettings(input: { breweryName?: unknown; breweryAddress?: unknown; printerIp?: unknown }): Promise<VenueSettingsView> {
  const data = {
    breweryName: text(input.breweryName, "The brewery name", 80, true),
    breweryAddress: text(input.breweryAddress, "The address", 200, false),
    printerIp: text(input.printerIp, "The printer address", 253, true),
  };
  if (data.printerIp !== undefined && !HOST.test(data.printerIp)) {
    throw new InvalidVenueSettingsError("The printer address should look like 192.168.1.51 (from the printer's self-test page).");
  }
  const before = getVenueSettings().printerIp;
  saved = await prisma.venueSettings.upsert({ where: { id: ID }, create: { id: ID, ...data }, update: data });

  const { printerIp } = getVenueSettings();
  if (printerIp !== before) {
    getPrinterService().setPrinterIp(printerIp);
    // Receipts that failed to print are retried against the printer's
    // address; send the queued ones to the new printer, not the old one.
    await prisma.printJob.updateMany({ where: { status: "FAILED" }, data: { printerIp } });
  }
  return getVenueSettings();
}
