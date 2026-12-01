-- AlterTable
ALTER TABLE "venue_feature_flags" ADD COLUMN     "kiosk_checkout_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "signature_retention_days" INTEGER NOT NULL DEFAULT 90,
ADD COLUMN     "tip_tier_high_percent" INTEGER NOT NULL DEFAULT 25,
ADD COLUMN     "tip_tier_low_percent" INTEGER NOT NULL DEFAULT 18,
ADD COLUMN     "tip_tier_medium_percent" INTEGER NOT NULL DEFAULT 20;

-- CreateTable
CREATE TABLE "signatures" (
    "id" TEXT NOT NULL,
    "tab_id" TEXT NOT NULL,
    "image_data" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signatures_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_tab_id_fkey" FOREIGN KEY ("tab_id") REFERENCES "tabs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
