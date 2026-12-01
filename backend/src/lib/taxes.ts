// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

// How a bill's taxes are computed, from the taxes each item's tax category
// charges. frontend/src/lib/taxes.ts mirrors this exactly, so what a guest
// or bartender is shown is what gets charged: change both together.
//
// Per item, active taxes apply in sortOrder:
//   PERCENT        amount% of the base
//   FLAT_PER_ITEM  amount, once per item sold
// A non-compound tax's base is the item's price; a compound tax's base is
// the price plus every tax applied to that item before it.
// Each tax is then summed across the bill and rounded to the cent as its
// own line (each one is remitted separately); the total is the sum of the
// rounded lines.

export type TaxKind = "PERCENT" | "FLAT_PER_ITEM";

export interface TaxDefinition {
  id: string;
  name: string;
  kind: TaxKind;
  /** Percent for PERCENT (6.25 = 6.25%), dollars per item for FLAT_PER_ITEM. Prisma Decimal, string or number. */
  amount: number | string | { toString(): string };
  compound: boolean;
  sortOrder: number;
  active: boolean;
}

export interface TaxableItem {
  price: number | string | { toString(): string };
  taxes: readonly TaxDefinition[];
}

export interface TaxLine {
  taxId: string;
  name: string;
  kind: TaxKind;
  rate: number;
  amount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function computeTaxLines(items: readonly TaxableItem[]): { lines: TaxLine[]; total: number } {
  const totals = new Map<string, { tax: TaxDefinition; raw: number }>();

  for (const item of items) {
    const price = Number(item.price);
    let appliedSoFar = 0;
    const ordered = item.taxes
      .filter((t) => t.active)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    for (const tax of ordered) {
      const rate = Number(tax.amount);
      const base = tax.compound ? price + appliedSoFar : price;
      const charged = tax.kind === "FLAT_PER_ITEM" ? rate : (base * rate) / 100;
      appliedSoFar += charged;
      const entry = totals.get(tax.id) ?? { tax, raw: 0 };
      entry.raw += charged;
      totals.set(tax.id, entry);
    }
  }

  const lines = [...totals.values()]
    .sort((a, b) => a.tax.sortOrder - b.tax.sortOrder || a.tax.name.localeCompare(b.tax.name))
    .map(({ tax, raw }) => ({ taxId: tax.id, name: tax.name, kind: tax.kind, rate: Number(tax.amount), amount: round2(raw) }))
    .filter((line) => line.amount !== 0);
  return { lines, total: round2(lines.reduce((sum, l) => sum + l.amount, 0)) };
}
