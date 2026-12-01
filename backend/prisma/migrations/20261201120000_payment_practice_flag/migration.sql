-- AlterTable
ALTER TABLE "payment_transactions" ADD COLUMN "practice" BOOLEAN NOT NULL DEFAULT false;

-- The mock providers never move real money. Older cash rows can't be told
-- apart, so they stay counted as real.
UPDATE "payment_transactions" SET "practice" = true WHERE "provider_id" IN ('MOCK', 'WEB_WALLET');
