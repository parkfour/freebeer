// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Prisma, type ItemCategory } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import type { ParsedItem } from "./ToastCsvParserService.js";

const SERIALIZABLE = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable };

/** A commit-time problem with the (already-parsed, manager-approved) item batch — thrown *inside* the transaction, so nothing from this batch is persisted, even items earlier in the array that looked fine on their own. */
export class ToastImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToastImportValidationError";
  }
}

export interface CommitResultItem {
  id: string;
  name: string;
  category: ItemCategory;
  variantIds: string[];
}

export interface CommitResult {
  itemCount: number;
  variantCount: number;
  items: CommitResultItem[];
}

/**
 * Writes a manager-approved batch of parsed Toast menu items to the
 * database — one Item per (name, category) pair (reusing an existing Item
 * if a prior import already created one with that exact name+category,
 * so re-running an import doesn't create duplicates), with one
 * ItemVariant per pour size / price tier.
 *
 * The whole batch runs in a single serializable transaction: if any item
 * fails validation partway through, everything committed so far in this
 * call rolls back — an import either fully lands or leaves no trace,
 * never a half-imported menu.
 */
export async function commitToastImport(items: ParsedItem[]): Promise<CommitResult> {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ToastImportValidationError("No items to import.");
  }

  return prisma.$transaction(async (tx) => {
    const results: CommitResultItem[] = [];
    // Always exists — the tax_categories migration seeds exactly one
    // default row (see TaxCategory's schema doc comment). A Toast
    // import doesn't know about tax categories at all; every newly
    // created item lands in the default one, for the owner to
    // reassign afterward in Manager Settings if it needs a different rate.
    const { id: defaultTaxCategoryId } = await tx.taxCategory.findFirstOrThrow({ where: { isDefault: true } });

    for (const item of items) {
      if (!item.name?.trim()) {
        throw new ToastImportValidationError("Every item needs a name.");
      }
      if (!item.variants || item.variants.length === 0) {
        throw new ToastImportValidationError(`Item "${item.name}" has no variants to import.`);
      }
      for (const variant of item.variants) {
        if (!variant.name?.trim()) {
          throw new ToastImportValidationError(`Item "${item.name}" has a variant with no name.`);
        }
        if (!(variant.price >= 0)) {
          throw new ToastImportValidationError(`Item "${item.name}" variant "${variant.name}" has an invalid price.`);
        }
      }

      let dbItem = await tx.item.findFirst({ where: { name: item.name, category: item.category } });
      if (!dbItem) {
        dbItem = await tx.item.create({ data: { name: item.name, category: item.category, taxCategoryId: defaultTaxCategoryId } });
      }

      const variantIds: string[] = [];
      for (const variant of item.variants) {
        const created = await tx.itemVariant.create({
          data: {
            itemId: dbItem.id,
            name: variant.name,
            price: variant.price,
            volumeOz: variant.volumeOz,
            sku: variant.sku,
          },
        });
        variantIds.push(created.id);
      }

      results.push({ id: dbItem.id, name: dbItem.name, category: dbItem.category, variantIds });
    }

    const variantCount = results.reduce((sum, r) => sum + r.variantIds.length, 0);
    return { itemCount: results.length, variantCount, items: results };
  }, SERIALIZABLE);
}
