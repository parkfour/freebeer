-- AlterTable
ALTER TABLE "payment_transactions" ADD COLUMN     "deposit_amount" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "venue_feature_flags" ADD COLUMN     "bottle_deposit_amount" DECIMAL(10,2) NOT NULL DEFAULT 0.10,
ADD COLUMN     "bottle_deposit_enabled" BOOLEAN NOT NULL DEFAULT false;
