-- CreateEnum
CREATE TYPE "PourSizeType" AS ENUM ('FULL_POUR', 'HALF_POUR', 'QUARTER_POUR', 'FLIGHT', 'CROWLER', 'GROWLER');

-- AlterTable
ALTER TABLE "item_variants" ADD COLUMN     "pour_size_type" "PourSizeType";

-- AlterTable
ALTER TABLE "venue_feature_flags" ADD COLUMN     "crowlers_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "flights_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "growlers_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "half_pours_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "quarter_pours_enabled" BOOLEAN NOT NULL DEFAULT true;

-- DataMigration: classify existing draft, tap-linked variants by name
-- keyword — a one-time fix for pre-existing rows only. Going forward,
-- pourSizeType is set explicitly by tap setup (pourSizeService.ts),
-- never guessed from a name again. Most-specific keyword wins; anything
-- left over on a tap-linked draft variant defaults to FULL_POUR.
UPDATE "item_variants" iv
SET "pour_size_type" = 'FLIGHT'
FROM "items" i
WHERE iv."item_id" = i."id" AND i."category" = 'DRAFT' AND iv."associated_tap_id" IS NOT NULL
  AND iv."name" ILIKE '%flight%';

UPDATE "item_variants" iv
SET "pour_size_type" = 'GROWLER'
FROM "items" i
WHERE iv."item_id" = i."id" AND i."category" = 'DRAFT' AND iv."associated_tap_id" IS NOT NULL
  AND iv."pour_size_type" IS NULL AND iv."name" ILIKE '%growler%';

UPDATE "item_variants" iv
SET "pour_size_type" = 'CROWLER'
FROM "items" i
WHERE iv."item_id" = i."id" AND i."category" = 'DRAFT' AND iv."associated_tap_id" IS NOT NULL
  AND iv."pour_size_type" IS NULL AND iv."name" ILIKE '%crowler%';

UPDATE "item_variants" iv
SET "pour_size_type" = 'FULL_POUR'
FROM "items" i
WHERE iv."item_id" = i."id" AND i."category" = 'DRAFT' AND iv."associated_tap_id" IS NOT NULL
  AND iv."pour_size_type" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "item_variants_item_id_associated_tap_id_pour_size_type_key" ON "item_variants"("item_id", "associated_tap_id", "pour_size_type");
