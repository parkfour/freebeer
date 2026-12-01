-- CreateEnum
CREATE TYPE "PricingRuleScopeType" AS ENUM ('CATEGORY', 'TAP', 'ITEM', 'VARIANT');

-- CreateEnum
CREATE TYPE "PricingRuleScheduleType" AS ENUM ('RECURRING', 'DATE_RANGE', 'MANUAL');

-- CreateEnum
CREATE TYPE "PricingRuleDiscountType" AS ENUM ('PERCENT_OFF', 'AMOUNT_OFF', 'FLAT_PRICE');

-- CreateTable
CREATE TABLE "pricing_rules" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "scope_type" "PricingRuleScopeType" NOT NULL,
    "category_scope" "ItemCategory",
    "tap_id" TEXT,
    "item_id" TEXT,
    "variant_id" TEXT,
    "schedule_type" "PricingRuleScheduleType" NOT NULL,
    "recurring_days_of_week" INTEGER[],
    "recurring_start_time" TEXT,
    "recurring_end_time" TEXT,
    "range_start" TIMESTAMP(3),
    "range_end" TIMESTAMP(3),
    "manual_activated_at" TIMESTAMP(3),
    "manual_expires_at" TIMESTAMP(3),
    "discount_type" "PricingRuleDiscountType" NOT NULL,
    "discount_value" DECIMAL(10,2) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pricing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pricing_rules_active_idx" ON "pricing_rules"("active");

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_tap_id_fkey" FOREIGN KEY ("tap_id") REFERENCES "taps"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "item_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
