-- AlterTable
ALTER TABLE "venue_feature_flags" ADD COLUMN     "tab_open_policy" TEXT NOT NULL DEFAULT 'NAME_ONLY',
ADD COLUMN     "tab_open_preauth_amount" DECIMAL(10,2) NOT NULL DEFAULT 50.00;
