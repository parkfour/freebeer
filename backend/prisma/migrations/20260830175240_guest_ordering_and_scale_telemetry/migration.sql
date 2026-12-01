-- CreateEnum
CREATE TYPE "GuestOrderRequestStatus" AS ENUM ('PENDING', 'FULFILLED', 'REJECTED');

-- AlterTable
ALTER TABLE "tabs" ADD COLUMN     "table_number" INTEGER;

-- AlterTable
ALTER TABLE "taps" ADD COLUMN     "tare_weight_lbs" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "guest_order_requests" (
    "id" TEXT NOT NULL,
    "tab_id" TEXT NOT NULL,
    "variant_id" TEXT NOT NULL,
    "status" "GuestOrderRequestStatus" NOT NULL DEFAULT 'PENDING',
    "order_item_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "guest_order_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "guest_order_requests_order_item_id_key" ON "guest_order_requests"("order_item_id");

-- AddForeignKey
ALTER TABLE "guest_order_requests" ADD CONSTRAINT "guest_order_requests_tab_id_fkey" FOREIGN KEY ("tab_id") REFERENCES "tabs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_order_requests" ADD CONSTRAINT "guest_order_requests_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "item_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_order_requests" ADD CONSTRAINT "guest_order_requests_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
