// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { parse } from "csv-parse/sync";
import type { ItemCategory } from "@prisma/client";

export interface ParsedVariant {
  name: string;
  price: number;
  volumeOz: number | null;
  sku: string | null;
  /** 1-based index of the data row this variant came from (header row is not counted) — for tracing a preview entry back to the source CSV. */
  rowNumber: number;
}

export interface ParsedItem {
  name: string;
  category: ItemCategory;
  /** The category label exactly as it appeared in the CSV, before mapping — shown in the preview UI so a manager can tell what was defaulted. */
  rawCategory: string;
  /** True when the source category was "Draft Beer" or "Taps" — these items need a tap assigned before they can actually be poured. */
  requiresTapAssignment: boolean;
  variants: ParsedVariant[];
}

export interface ParseWarning {
  rowNumber: number;
  message: string;
}

export interface ParseResult {
  items: ParsedItem[];
  warnings: ParseWarning[];
}

/** A structural problem with the CSV itself (unparseable, or missing the one column we can't work without) — distinct from row-level messiness, which is tolerated and reported as warnings instead. */
export class ToastCsvFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToastCsvFormatError";
  }
}

const CATEGORY_MAP: Record<string, ItemCategory> = {
  "draft beer": "DRAFT",
  taps: "DRAFT",
  cans: "CAN_BOTTLE",
  bottles: "CAN_BOTTLE",
  "cans & bottles": "CAN_BOTTLE",
  "cans and bottles": "CAN_BOTTLE",
  merch: "MERCH",
  merchandise: "MERCH",
  food: "FOOD",
};

const TAP_ASSIGNMENT_CATEGORIES = new Set(["draft beer", "taps"]);

const VOLUME_OZ_PATTERN = /(\d+(?:\.\d+)?)\s*oz\b/i;

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

/** Reads the first present, non-blank field among several possible Toast column-name spellings. */
function pick(record: Record<string, string>, candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    const key = Object.keys(record).find((k) => normalize(k) === normalize(candidate));
    if (key !== undefined) {
      const value = record[key]?.trim();
      if (value) return value;
    }
  }
  return undefined;
}

function extractVolumeOz(variantName: string): number | null {
  const match = VOLUME_OZ_PATTERN.exec(variantName);
  return match ? Number(match[1]) : null;
}

function parsePrice(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = raw.replace(/[$,]/g, "").trim();
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * Parses a raw Toast POS menu export CSV into structured, categorized
 * items ready for a manager's dry-run preview. Deliberately tolerant of
 * real-world messiness (missing optional columns, blank/invalid cells,
 * unrecognized categories) — those are collected as warnings and the
 * affected row is skipped, rather than aborting the whole import. Only
 * genuine structural problems (the file can't be parsed as CSV at all, or
 * has no "Menu Item" column to key off of) throw ToastCsvFormatError.
 */
export function parseToastCsv(csvText: string): ParseResult {
  let headerNames: string[] | undefined;
  let records: Record<string, string>[];

  try {
    records = parse(csvText, {
      columns: (header: string[]) => {
        headerNames = header;
        return header.map((h) => h.trim());
      },
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
      bom: true,
    }) as Record<string, string>[];
  } catch (err) {
    throw new ToastCsvFormatError(`Could not parse this file as CSV: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!headerNames || !headerNames.some((h) => normalize(h) === "menu item")) {
    throw new ToastCsvFormatError('This CSV has no "Menu Item" column — it doesn\'t look like a Toast menu export.');
  }

  const warnings: ParseWarning[] = [];
  const itemsByKey = new Map<string, ParsedItem>();

  records.forEach((record, index) => {
    const rowNumber = index + 1;

    const name = pick(record, ["Menu Item"]);
    if (!name) {
      warnings.push({ rowNumber, message: `Row ${rowNumber}: missing "Menu Item" name — row skipped.` });
      return;
    }

    const priceRaw = pick(record, ["Price"]);
    const price = parsePrice(priceRaw);
    if (price === null) {
      warnings.push({
        rowNumber,
        message: `Row ${rowNumber}: missing or invalid Price ("${priceRaw ?? ""}") for "${name}" — row skipped.`,
      });
      return;
    }

    const rawCategory = pick(record, ["Sales Category", "Master Category"]) ?? "";
    const normalizedCategory = normalize(rawCategory);
    let category = CATEGORY_MAP[normalizedCategory];
    if (!category) {
      category = "MERCH";
      warnings.push({
        rowNumber,
        message: rawCategory
          ? `Row ${rowNumber}: unrecognized category "${rawCategory}" for "${name}" — defaulted to MERCH.`
          : `Row ${rowNumber}: no category provided for "${name}" — defaulted to MERCH.`,
      });
    }

    const variantName = pick(record, ["Price Name", "Option Group"]) ?? "Regular";
    const sku = pick(record, ["SKU", "PLU"]) ?? null;

    const key = `${name}||${category}`;
    let item = itemsByKey.get(key);
    if (!item) {
      item = {
        name,
        category,
        rawCategory: rawCategory || category,
        requiresTapAssignment: TAP_ASSIGNMENT_CATEGORIES.has(normalizedCategory),
        variants: [],
      };
      itemsByKey.set(key, item);
    }
    item.variants.push({ name: variantName, price, volumeOz: extractVolumeOz(variantName), sku, rowNumber });
  });

  return { items: [...itemsByKey.values()], warnings };
}
