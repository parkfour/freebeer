-- AlterTable
ALTER TABLE "guest_order_requests" ADD COLUMN     "client_request_id" TEXT;

-- CreateIndex
CREATE INDEX "guest_order_requests_client_request_id_idx" ON "guest_order_requests"("client_request_id");
