-- CreateTable
CREATE TABLE "tax_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rate_percent" INTEGER NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "tax_categories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_categories_name_key" ON "tax_categories"("name");

-- Seed the single default category, preserving today's flat-8% behavior
-- exactly until an owner actually splits categories out — see
-- TaxCategory's schema doc comment. Marked is_default so any code path
-- that creates an Item without the owner choosing explicitly (Toast
-- import, auto-created crowler/growler variants, the dev seed script)
-- has a clean fallback to look up.
INSERT INTO "tax_categories" ("id", "name", "rate_percent", "is_default")
VALUES ('00000000-0000-0000-0000-000000000001', 'Standard', 8, true);

-- AlterTable: add as nullable, backfill every existing item to the
-- seeded default, then enforce NOT NULL — a plain NOT NULL ADD COLUMN
-- would fail against any existing item row.
ALTER TABLE "items" ADD COLUMN "tax_category_id" TEXT;
UPDATE "items" SET "tax_category_id" = '00000000-0000-0000-0000-000000000001';
ALTER TABLE "items" ALTER COLUMN "tax_category_id" SET NOT NULL;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_tax_category_id_fkey" FOREIGN KEY ("tax_category_id") REFERENCES "tax_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "payment_transactions" ADD COLUMN "tax_amount" DECIMAL(10,2);
