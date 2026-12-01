-- Multiple configurable taxes per tax category (see the Tax model in schema.prisma).

-- CreateEnum
CREATE TYPE "TaxKind" AS ENUM ('PERCENT', 'FLAT_PER_ITEM');

-- CreateTable
CREATE TABLE "taxes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "TaxKind" NOT NULL DEFAULT 'PERCENT',
    "amount" DECIMAL(10,4) NOT NULL,
    "compound" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "taxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_transaction_taxes" (
    "id" TEXT NOT NULL,
    "payment_transaction_id" TEXT NOT NULL,
    "tax_id" TEXT,
    "name" TEXT NOT NULL,
    "kind" "TaxKind" NOT NULL,
    "rate" DECIMAL(10,4) NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_transaction_taxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_TaxToTaxCategory" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_TaxToTaxCategory_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "taxes_name_key" ON "taxes"("name");

-- CreateIndex
CREATE INDEX "payment_transaction_taxes_payment_transaction_id_idx" ON "payment_transaction_taxes"("payment_transaction_id");

-- CreateIndex
CREATE INDEX "payment_transaction_taxes_tax_id_idx" ON "payment_transaction_taxes"("tax_id");

-- CreateIndex
CREATE INDEX "_TaxToTaxCategory_B_index" ON "_TaxToTaxCategory"("B");

-- AddForeignKey
ALTER TABLE "payment_transaction_taxes" ADD CONSTRAINT "payment_transaction_taxes_payment_transaction_id_fkey" FOREIGN KEY ("payment_transaction_id") REFERENCES "payment_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_TaxToTaxCategory" ADD CONSTRAINT "_TaxToTaxCategory_A_fkey" FOREIGN KEY ("A") REFERENCES "taxes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_TaxToTaxCategory" ADD CONSTRAINT "_TaxToTaxCategory_B_fkey" FOREIGN KEY ("B") REFERENCES "tax_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Each existing tax category becomes one tax at its current rate, linked to
-- that category, so nothing is charged differently after this migration.
-- ("_TaxToTaxCategory": A = tax id, B = tax category id.)
INSERT INTO "taxes" ("id", "name", "kind", "amount", "updated_at")
SELECT gen_random_uuid()::text, "name" || ' tax', 'PERCENT', "rate_percent", now()
FROM "tax_categories"
WHERE "rate_percent" > 0;

INSERT INTO "_TaxToTaxCategory" ("A", "B")
SELECT t."id", c."id"
FROM "tax_categories" c
JOIN "taxes" t ON t."name" = c."name" || ' tax'
WHERE c."rate_percent" > 0;
