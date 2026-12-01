// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import type { ParsedItem } from "../../src/services/ToastCsvParserService.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, "../fixtures/toast-csv");

function loadFixture(name: string): string {
  return readFileSync(join(FIXTURES_DIR, name), "utf-8");
}

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "menu-import-test-password";
let importerCreds: { staffUsername: string; staffPassword: string };
let unprivilegedUsername: string;

describe("Milestone 3: POST /api/menu/import/toast-csv", () => {
  beforeAll(async () => {
    const passwordHash = await hashPassword(staffPassword);
    const privilege = await prisma.privilege.upsert({
      where: { key: PRIVILEGE_KEYS.MANAGE_MENU_IMPORT },
      update: {},
      create: { key: PRIVILEGE_KEYS.MANAGE_MENU_IMPORT, description: "test" },
    });
    const category = await prisma.privilegeCategory.create({ data: { name: `Menu Import Test ${randomUUID()}` } });
    await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

    const importerUsername = `importer-${randomUUID()}`;
    const importer = await prisma.staffUser.create({ data: { username: importerUsername, passwordHash } });
    await prisma.staffUserCategory.create({ data: { staffUserId: importer.id, categoryId: category.id } });
    importerCreds = { staffUsername: importerUsername, staffPassword };

    unprivilegedUsername = `unprivileged-${randomUUID()}`;
    await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("dry-run preview", () => {
    it("parses a CSV string payload without writing anything to the database", async () => {
      const before = await prisma.item.count();

      const res = await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ csv: loadFixture("sample-menu.csv") })
        .expect(200);

      expect(res.body.dryRun).toBe(true);
      expect(res.body.items).toHaveLength(5);
      expect(res.body.warnings).toEqual([]);

      const after = await prisma.item.count();
      expect(after).toBe(before);
    });

    it("parses a multipart CSV file upload the same way", async () => {
      const res = await request(app)
        .post("/api/menu/import/toast-csv")
        .attach("file", Buffer.from(loadFixture("sample-menu.csv")), "sample-menu.csv")
        .expect(200);

      expect(res.body.dryRun).toBe(true);
      expect(res.body.items).toHaveLength(5);
      const ipa = res.body.items.find((i: ParsedItem) => i.name === "House IPA");
      expect(ipa.requiresTapAssignment).toBe(true);
      expect(ipa.variants).toHaveLength(3);
    });

    it("surfaces warnings for messy rows without failing the whole preview", async () => {
      const res = await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ csv: loadFixture("messy-menu.csv") })
        .expect(200);

      expect(res.body.items).toHaveLength(3);
      expect(res.body.warnings.length).toBeGreaterThan(0);
    });

    it("rejects a genuinely corrupt CSV with 400 and writes nothing", async () => {
      const before = await prisma.item.count();

      const res = await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ csv: loadFixture("corrupt-missing-menu-item-column.csv") })
        .expect(400);

      expect(res.body.error).toMatch(/Menu Item/);
      expect(await prisma.item.count()).toBe(before);
    });

    it("rejects a request with no file, csv, or items", async () => {
      await request(app).post("/api/menu/import/toast-csv").send({}).expect(400);
    });
  });

  describe("commit privilege gating", () => {
    it("rejects with 401 when no staff credentials are provided", async () => {
      const items: ParsedItem[] = [
        {
          name: `No Creds ${randomUUID()}`,
          category: "MERCH",
          rawCategory: "Merch",
          requiresTapAssignment: false,
          variants: [{ name: "Regular", price: 10, volumeOz: null, sku: null, rowNumber: 1 }],
        },
      ];
      const res = await request(app).post("/api/menu/import/toast-csv").send({ items }).expect(401);
      expect(res.body.error).toMatch(/staffUsername/);
    });

    it("rejects with 403 when credentials are valid but lack MANAGE_MENU_IMPORT", async () => {
      const items: ParsedItem[] = [
        {
          name: `Wrong Privilege ${randomUUID()}`,
          category: "MERCH",
          rawCategory: "Merch",
          requiresTapAssignment: false,
          variants: [{ name: "Regular", price: 10, volumeOz: null, sku: null, rowNumber: 1 }],
        },
      ];
      const res = await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ items, staffUsername: unprivilegedUsername, staffPassword })
        .expect(403);
      expect(res.body.error).toMatch(/MANAGE_MENU_IMPORT/);
    });
  });

  describe("commit", () => {
    it("creates relational Item + ItemVariant records from a manager-approved batch", async () => {
      const itemName = `Import Test Beer ${randomUUID()}`;
      const items: ParsedItem[] = [
        {
          name: itemName,
          category: "DRAFT",
          rawCategory: "Draft Beer",
          requiresTapAssignment: true,
          variants: [
            { name: "16oz Pint", price: 7, volumeOz: 16, sku: "TB-16", rowNumber: 1 },
            { name: "32oz Crowler", price: 13, volumeOz: 32, sku: "TB-32", rowNumber: 2 },
          ],
        },
      ];

      const res = await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ items, ...importerCreds })
        .expect(201);

      expect(res.body.dryRun).toBe(false);
      expect(res.body.itemCount).toBe(1);
      expect(res.body.variantCount).toBe(2);

      const dbItem = await prisma.item.findFirstOrThrow({
        where: { name: itemName },
        include: { variants: true },
      });
      expect(dbItem.category).toBe("DRAFT");
      expect(dbItem.variants).toHaveLength(2);
      const pint = dbItem.variants.find((v) => v.name === "16oz Pint")!;
      expect(Number(pint.price)).toBe(7);
      expect(pint.volumeOz).toBe(16);
      expect(pint.sku).toBe("TB-16");
    });

    it("reuses an existing Item with the same name+category on a second import instead of duplicating it", async () => {
      const itemName = `Import Reuse Test ${randomUUID()}`;
      const firstBatch: ParsedItem[] = [
        {
          name: itemName,
          category: "MERCH",
          rawCategory: "Merch",
          requiresTapAssignment: false,
          variants: [{ name: "Medium", price: 20, volumeOz: null, sku: null, rowNumber: 1 }],
        },
      ];
      await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ items: firstBatch, ...importerCreds })
        .expect(201);

      const secondBatch: ParsedItem[] = [
        {
          name: itemName,
          category: "MERCH",
          rawCategory: "Merch",
          requiresTapAssignment: false,
          variants: [{ name: "Large", price: 20, volumeOz: null, sku: null, rowNumber: 1 }],
        },
      ];
      await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ items: secondBatch, ...importerCreds })
        .expect(201);

      const matchingItems = await prisma.item.findMany({ where: { name: itemName }, include: { variants: true } });
      expect(matchingItems).toHaveLength(1); // not duplicated
      expect(matchingItems[0].variants.map((v) => v.name).sort()).toEqual(["Large", "Medium"]);
    });

    it("rolls back the entire batch if any item in it is invalid — nothing from that call is persisted", async () => {
      const goodName = `Rollback Good ${randomUUID()}`;
      const badName = `Rollback Bad ${randomUUID()}`;
      const items: ParsedItem[] = [
        {
          name: goodName,
          category: "MERCH",
          rawCategory: "Merch",
          requiresTapAssignment: false,
          variants: [{ name: "Regular", price: 10, volumeOz: null, sku: null, rowNumber: 1 }],
        },
        {
          name: badName,
          category: "MERCH",
          rawCategory: "Merch",
          requiresTapAssignment: false,
          variants: [{ name: "Regular", price: -5, volumeOz: null, sku: null, rowNumber: 2 }],
        },
      ];

      const res = await request(app)
        .post("/api/menu/import/toast-csv")
        .send({ items, ...importerCreds })
        .expect(400);
      expect(res.body.error).toBeTruthy();

      expect(await prisma.item.findFirst({ where: { name: goodName } })).toBeNull();
      expect(await prisma.item.findFirst({ where: { name: badName } })).toBeNull();
    });
  });
});
