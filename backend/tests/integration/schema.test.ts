// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

describe("Milestone 1: database migration", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("connects to the test database", async () => {
    const result = await prisma.$queryRawUnsafe<{ ok: number }[]>("SELECT 1 as ok");
    expect(result[0].ok).toBe(1);
  });

  it("creates all expected tables from the migration", async () => {
    const rows = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const tableNames = rows.map((r) => r.table_name).sort();
    expect(tableNames).toEqual(
      expect.arrayContaining(["taps", "items", "item_variants", "tabs", "order_items"])
    );
  });

  it("enforces a unique constraint on tap_number", async () => {
    await prisma.tap.deleteMany({ where: { tapNumber: 999 } });
    await prisma.tap.create({
      data: {
        tapNumber: 999,
        beerName: "Duplicate Test Beer",
        style: "Test Style",
        abv: 5,
        kegCapacityOz: 100,
        remainingOz: 100,
      },
    });

    await expect(
      prisma.tap.create({
        data: {
          tapNumber: 999,
          beerName: "Another Beer",
          style: "Test Style",
          abv: 5,
          kegCapacityOz: 100,
          remainingOz: 100,
        },
      })
    ).rejects.toThrow();

    await prisma.tap.deleteMany({ where: { tapNumber: 999 } });
  });

  it("cascades item variant deletion when the parent item is deleted", async () => {
    const item = await prisma.item.create({
      data: { name: "Temp Cascade Item", category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001", active: true },
    });
    const variant = await prisma.itemVariant.create({
      data: { itemId: item.id, name: "Temp Variant", price: "1.00" },
    });

    await prisma.item.delete({ where: { id: item.id } });

    const found = await prisma.itemVariant.findUnique({ where: { id: variant.id } });
    expect(found).toBeNull();
  });
});
