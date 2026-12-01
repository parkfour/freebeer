-- When a refund happened and how much it returned, so reports can book it on
-- its own day (see PaymentTransaction.refundedAt in schema.prisma).
ALTER TABLE "payment_transactions" ADD COLUMN "refunded_at" TIMESTAMP(3),
ADD COLUMN "refunded_amount" DECIMAL(10,2);

-- Backfill existing refunds from the append-only audit ledger: the refund
-- event's own timestamp, and the cash refund's recorded amount. Card refund
-- events don't record an amount, so those take the full amount + tip, which
-- is what a card refund defaults to.
UPDATE "payment_transactions" AS p
SET "refunded_at" = a."created_at",
    "refunded_amount" = CASE
      WHEN a."event" = 'CASH_REFUNDED' AND (a."detail"->>'amount') IS NOT NULL THEN (a."detail"->>'amount')::numeric
      ELSE p."amount" + p."tip_amount"
    END
FROM (
  SELECT DISTINCT ON ("transaction_id") "transaction_id", "created_at", "event", "detail"
  FROM "audit_ledger"
  WHERE "event" IN ('REFUNDED', 'CASH_REFUNDED')
  ORDER BY "transaction_id", "created_at"
) AS a
WHERE p."id" = a."transaction_id" AND p."state" = 'REFUNDED';

-- Any refunded row with no ledger entry: its last update is the best record.
UPDATE "payment_transactions"
SET "refunded_at" = "updated_at", "refunded_amount" = "amount" + "tip_amount"
WHERE "state" = 'REFUNDED' AND "refunded_at" IS NULL;
