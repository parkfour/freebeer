// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseToastCsv, ToastCsvFormatError } from "../../src/services/ToastCsvParserService.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, "../fixtures/toast-csv");

function loadFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, name), "utf-8");
}

describe("ToastCsvParserService", () => {
  describe("a well-formed export (sample-menu.csv)", () => {
    const result = parseToastCsv(loadFixture("sample-menu.csv"));

    it("produces no warnings", () => {
      expect(result.warnings).toEqual([]);
    });

    it("groups multiple pour-size rows for the same draft beer into one item with several variants", () => {
      const ipa = result.items.find((i) => i.name === "House IPA");
      expect(ipa).toBeDefined();
      expect(ipa!.category).toBe("DRAFT");
      expect(ipa!.rawCategory).toBe("Draft Beer");
      expect(ipa!.requiresTapAssignment).toBe(true);
      expect(ipa!.variants).toEqual([
        { name: "4oz Flight", price: 3, volumeOz: 4, sku: "IPA-4", rowNumber: 1 },
        { name: "16oz Pint", price: 7, volumeOz: 16, sku: "IPA-16", rowNumber: 2 },
        { name: "32oz Crowler", price: 13, volumeOz: 32, sku: "IPA-32", rowNumber: 3 },
      ]);
    });

    it('maps "Taps" to DRAFT and flags it for tap assignment same as "Draft Beer"', () => {
      const pilsner = result.items.find((i) => i.name === "Pilsner");
      expect(pilsner?.category).toBe("DRAFT");
      expect(pilsner?.requiresTapAssignment).toBe(true);
    });

    it('maps "Cans" to CAN_BOTTLE and does not flag it for tap assignment', () => {
      const water = result.items.find((i) => i.name === "Sparkling Water");
      expect(water?.category).toBe("CAN_BOTTLE");
      expect(water?.requiresTapAssignment).toBe(false);
      expect(water?.variants[0]).toEqual({ name: "Can", price: 3, volumeOz: null, sku: "SW-CAN", rowNumber: 5 });
    });

    it("groups multiple merch sizes under one item, with no volumeOz", () => {
      const hoodie = result.items.find((i) => i.name === "Taproom Hoodie");
      expect(hoodie?.category).toBe("MERCH");
      expect(hoodie?.variants).toEqual([
        { name: "Medium", price: 45, volumeOz: null, sku: "HOOD-M", rowNumber: 6 },
        { name: "Large", price: 45, volumeOz: null, sku: "HOOD-L", rowNumber: 7 },
      ]);
    });

    it("treats a blank SKU cell as no SKU rather than an empty string", () => {
      const pretzel = result.items.find((i) => i.name === "Pretzel");
      expect(pretzel?.category).toBe("FOOD");
      expect(pretzel?.variants[0].sku).toBeNull();
    });

    it("produces exactly 5 items", () => {
      expect(result.items).toHaveLength(5);
    });
  });

  describe("a messy real-world export (messy-menu.csv)", () => {
    const result = parseToastCsv(loadFixture("messy-menu.csv"));

    it("does not crash despite missing SKU/PLU columns and irregular data, and still extracts the good rows", () => {
      expect(result.items.map((i) => i.name).sort()).toEqual(["Kombucha", "Seasonal Sour", "Stout"]);
    });

    it('falls back from "Sales Category" to "Master Category" when only the latter is present', () => {
      const stout = result.items.find((i) => i.name === "Stout");
      expect(stout?.category).toBe("DRAFT");
      expect(stout?.rawCategory).toBe("draft beer"); // category mapping is case-insensitive
      expect(stout?.requiresTapAssignment).toBe(true);
    });

    it("falls back to Option Group for the variant name when Price Name is not a column at all", () => {
      const stout = result.items.find((i) => i.name === "Stout");
      expect(stout?.variants.map((v) => v.name)).toEqual(["16oz Pint", "32oz Crowler"]);
      expect(stout?.variants.map((v) => v.volumeOz)).toEqual([16, 32]);
    });

    it("skips a row with a blank Menu Item name and warns about it, without crashing", () => {
      expect(result.warnings.some((w) => w.rowNumber === 3 && /missing/i.test(w.message))).toBe(true);
    });

    it("skips a row with a non-numeric Price and warns about it, dropping the item entirely if it has no other rows", () => {
      expect(result.warnings.some((w) => w.rowNumber === 4 && /price/i.test(w.message))).toBe(true);
      expect(result.items.find((i) => i.name === "Trucker Hat")).toBeUndefined();
    });

    it("defaults an unrecognized category to MERCH and warns about it, without dropping the row", () => {
      const seasonal = result.items.find((i) => i.name === "Seasonal Sour");
      expect(seasonal).toBeDefined();
      expect(seasonal!.category).toBe("MERCH");
      expect(seasonal!.rawCategory).toBe("Seasonal Specials");
      expect(seasonal!.requiresTapAssignment).toBe(false); // MERCH, even though the name looks like a beer
      expect(result.warnings.some((w) => w.rowNumber === 5 && /unrecognized category/i.test(w.message))).toBe(true);
    });

    it("defaults the variant name to \"Regular\" when neither Price Name nor Option Group is usable", () => {
      const kombucha = result.items.find((i) => i.name === "Kombucha");
      expect(kombucha?.category).toBe("CAN_BOTTLE"); // "CANS" matched case-insensitively
      expect(kombucha?.variants).toEqual([{ name: "Regular", price: 4.5, volumeOz: null, sku: null, rowNumber: 6 }]);
    });

    it("produces exactly 3 usable warnings (blank name, bad price, unrecognized category)", () => {
      expect(result.warnings).toHaveLength(3);
    });
  });

  describe("a header-only export (empty-menu.csv)", () => {
    it("returns an empty item list rather than treating an empty menu as an error", () => {
      const result = parseToastCsv(loadFixture("empty-menu.csv"));
      expect(result.items).toEqual([]);
      expect(result.warnings).toEqual([]);
    });
  });

  describe("a genuinely corrupt export", () => {
    it('throws ToastCsvFormatError when the CSV has no "Menu Item" column at all', () => {
      const corrupt = loadFixture("corrupt-missing-menu-item-column.csv");
      expect(() => parseToastCsv(corrupt)).toThrow(ToastCsvFormatError);
    });

    it("throws ToastCsvFormatError on an empty string", () => {
      expect(() => parseToastCsv("")).toThrow(ToastCsvFormatError);
    });

    it("throws ToastCsvFormatError on non-CSV garbage with no header row", () => {
      expect(() => parseToastCsv("this is not a csv file at all, just some prose.")).toThrow(ToastCsvFormatError);
    });
  });
});
