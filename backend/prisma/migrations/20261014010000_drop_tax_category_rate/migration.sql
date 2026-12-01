-- A category's rate now lives in its taxes (20261014000000_taxes copied each
-- non-zero rate into one), so the single whole-number rate is gone.
ALTER TABLE "tax_categories" DROP COLUMN "rate_percent";
