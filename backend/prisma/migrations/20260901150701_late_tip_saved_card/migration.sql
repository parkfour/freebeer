-- AlterTable
ALTER TABLE "payment_transactions" ADD COLUMN     "card_save_consent_at" TIMESTAMP(3),
ADD COLUMN     "card_save_consent_given" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "parent_transaction_id" TEXT,
ADD COLUMN     "provider_customer_id" TEXT,
ADD COLUMN     "saved_payment_method_id" TEXT;

-- CreateIndex
CREATE INDEX "payment_transactions_parent_transaction_id_idx" ON "payment_transactions"("parent_transaction_id");

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_parent_transaction_id_fkey" FOREIGN KEY ("parent_transaction_id") REFERENCES "payment_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
