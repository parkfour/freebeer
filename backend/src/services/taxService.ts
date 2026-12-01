// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Prisma, type Tax } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export class TaxNotFoundError extends Error {
  constructor(public taxId: string) {
    super(`Tax ${taxId} not found.`);
    this.name = "TaxNotFoundError";
  }
}

export class InvalidTaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTaxError";
  }
}

export interface TaxInput {
  name?: unknown;
  kind?: unknown;
  amount?: unknown;
  compound?: unknown;
  sortOrder?: unknown;
  active?: unknown;
}

type TaxData = { name?: string; kind?: "PERCENT" | "FLAT_PER_ITEM"; amount?: number; compound?: boolean; sortOrder?: number; active?: boolean };

/** Every tax, retired ones included (past payments' snapshots name them), in charging order. */
export function listTaxes(): Promise<Tax[]> {
  return prisma.tax.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}

export async function createTax(input: TaxInput): Promise<Tax> {
  const data = validate(input, true);
  return prisma.tax.create({ data: data as Required<Pick<TaxData, "name" | "amount">> & TaxData }).catch(rethrowDuplicateName);
}

/** Edits a tax; retire one with active: false rather than deleting it. */
export async function updateTax(id: string, input: TaxInput): Promise<Tax> {
  const existing = await prisma.tax.findUnique({ where: { id } });
  if (!existing) throw new TaxNotFoundError(id);
  // Re-check the amount against the (possibly unchanged) kind: a 50¢ flat fee switched to PERCENT stays valid, 500 doesn't.
  const data = validate({ ...input, kind: input.kind ?? existing.kind, amount: input.amount ?? Number(existing.amount) }, false);
  return prisma.tax.update({ where: { id }, data }).catch(rethrowDuplicateName);
}

function validate(input: TaxInput, creating: boolean): TaxData {
  const data: TaxData = {};
  if (creating || input.name !== undefined) {
    if (typeof input.name !== "string" || !input.name.trim()) throw new InvalidTaxError("name is required.");
    data.name = input.name.trim();
  }
  const kind = input.kind ?? "PERCENT";
  if (kind !== "PERCENT" && kind !== "FLAT_PER_ITEM") throw new InvalidTaxError('kind must be "PERCENT" or "FLAT_PER_ITEM".');
  data.kind = kind;
  if (creating || input.amount !== undefined) {
    const amount = input.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) throw new InvalidTaxError("amount must be a number of 0 or more.");
    if (kind === "PERCENT" && amount > 100) throw new InvalidTaxError("a percentage tax can't be more than 100%.");
    data.amount = amount;
  }
  if (input.compound !== undefined) {
    if (typeof input.compound !== "boolean") throw new InvalidTaxError("compound must be true or false.");
    data.compound = input.compound;
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isInteger(input.sortOrder)) throw new InvalidTaxError("sortOrder must be a whole number.");
    data.sortOrder = input.sortOrder as number;
  }
  if (input.active !== undefined) {
    if (typeof input.active !== "boolean") throw new InvalidTaxError("active must be true or false.");
    data.active = input.active;
  }
  return data;
}

function rethrowDuplicateName(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    throw new InvalidTaxError("A tax with that name already exists.");
  }
  throw err;
}
