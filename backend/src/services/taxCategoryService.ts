// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";

export class TaxCategoryNotFoundError extends Error {
  constructor(public categoryId: string) {
    super(`Tax category ${categoryId} not found.`);
    this.name = "TaxCategoryNotFoundError";
  }
}

export class InvalidTaxCategoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTaxCategoryError";
  }
}

export class TaxCategoryInUseError extends Error {
  constructor(public categoryId: string, public itemCount: number) {
    super(`Tax category ${categoryId} is still assigned to ${itemCount} item${itemCount === 1 ? "" : "s"} — reassign them first.`);
    this.name = "TaxCategoryInUseError";
  }
}

/**
 * Thrown whenever an action would leave zero categories marked
 * default — deleting the current default, or explicitly unsetting
 * isDefault on it via update without another category taking its
 * place. There must always be exactly one, since it's the fallback
 * every programmatic item-creation path relies on.
 */
export class NoDefaultTaxCategoryWouldRemainError extends Error {
  constructor() {
    super("Every venue needs exactly one default tax category — mark a different one as default first, rather than unsetting this one.");
    this.name = "NoDefaultTaxCategoryWouldRemainError";
  }
}

function validateName(name: unknown): string {
  if (typeof name !== "string" || !name.trim()) throw new InvalidTaxCategoryError("name is required.");
  return name.trim();
}

/** The taxes a category charges, as ids; each must name an existing tax. */
async function validateTaxIds(taxIds: unknown): Promise<{ set: { id: string }[] }> {
  if (!Array.isArray(taxIds) || !taxIds.every((id) => typeof id === "string")) {
    throw new InvalidTaxCategoryError("taxIds must be a list of tax ids.");
  }
  const unique = [...new Set(taxIds as string[])];
  if ((await prisma.tax.count({ where: { id: { in: unique } } })) !== unique.length) {
    throw new InvalidTaxCategoryError("taxIds names a tax that doesn't exist.");
  }
  return { set: unique.map((id) => ({ id })) };
}

const withTaxes = { taxes: { orderBy: [{ sortOrder: "asc" as const }, { name: "asc" as const }] } };
export type TaxCategoryWithTaxes = Prisma.TaxCategoryGetPayload<{ include: typeof withTaxes }>;

export function listTaxCategories(): Promise<TaxCategoryWithTaxes[]> {
  return prisma.taxCategory.findMany({ orderBy: { name: "asc" }, include: withTaxes });
}

/**
 * The fallback every code path that creates an Item without the owner
 * choosing a category explicitly falls back to (Toast CSV import,
 * pourSizeService.ts's auto-created crowler/growler variants, the dev
 * seed script) — see TaxCategory's schema doc comment. The migration
 * that introduced this table always seeds exactly one default row, so
 * this should never actually be null in practice; the error exists so
 * a future change that somehow leaves zero categories fails loudly
 * instead of item-creation silently breaking with a cryptic FK error.
 */
export async function getDefaultTaxCategoryId(): Promise<string> {
  const category = await prisma.taxCategory.findFirst({ where: { isDefault: true } });
  if (!category) throw new InvalidTaxCategoryError("No default tax category is configured.");
  return category.id;
}

export async function createTaxCategory(input: { name: string; taxIds?: unknown; isDefault?: boolean }): Promise<TaxCategoryWithTaxes> {
  const name = validateName(input.name);
  const taxes = await validateTaxIds(input.taxIds ?? []);

  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.taxCategory.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    }
    return tx.taxCategory.create({ data: { name, isDefault: input.isDefault === true, taxes: { connect: taxes.set } }, include: withTaxes });
  });
}

export async function updateTaxCategory(
  id: string,
  input: { name?: string; taxIds?: unknown; isDefault?: boolean }
): Promise<TaxCategoryWithTaxes> {
  const existing = await prisma.taxCategory.findUnique({ where: { id } });
  if (!existing) throw new TaxCategoryNotFoundError(id);

  const data: Prisma.TaxCategoryUpdateInput = {};
  if (input.name !== undefined) data.name = validateName(input.name);
  if (input.taxIds !== undefined) data.taxes = await validateTaxIds(input.taxIds);

  return prisma.$transaction(async (tx) => {
    if (input.isDefault === true) {
      await tx.taxCategory.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } });
      data.isDefault = true;
    } else if (input.isDefault === false && existing.isDefault) {
      throw new NoDefaultTaxCategoryWouldRemainError();
    }
    return tx.taxCategory.update({ where: { id }, data, include: withTaxes });
  });
}

export async function deleteTaxCategory(id: string): Promise<void> {
  const existing = await prisma.taxCategory.findUnique({ where: { id } });
  if (!existing) throw new TaxCategoryNotFoundError(id);
  if (existing.isDefault) throw new NoDefaultTaxCategoryWouldRemainError();

  const itemCount = await prisma.item.count({ where: { taxCategoryId: id } });
  if (itemCount > 0) throw new TaxCategoryInUseError(id, itemCount);

  await prisma.taxCategory.delete({ where: { id } });
}
