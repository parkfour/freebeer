-- CreateEnum
CREATE TYPE "CashDrawerSessionStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CashDrawerEventType" AS ENUM ('SALE', 'REFUND', 'DROP', 'PAID_IN', 'PAID_OUT', 'NO_SALE');

-- CreateTable
CREATE TABLE "cash_drawer_config" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "printer_ip" TEXT NOT NULL,
    "pulse_pin" INTEGER NOT NULL DEFAULT 0,
    "pulse_on_ms" INTEGER NOT NULL DEFAULT 60,
    "pulse_off_ms" INTEGER NOT NULL DEFAULT 120,
    "model_name" TEXT,
    "configured" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_drawer_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_drawer_sessions" (
    "id" TEXT NOT NULL,
    "staff_name" TEXT,
    "starting_float" DECIMAL(10,2) NOT NULL,
    "status" "CashDrawerSessionStatus" NOT NULL DEFAULT 'OPEN',
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),
    "closed_by_name" TEXT,
    "counted_amount" DECIMAL(10,2),
    "expected_amount" DECIMAL(10,2),
    "over_short" DECIMAL(10,2),

    CONSTRAINT "cash_drawer_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_drawer_events" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "type" "CashDrawerEventType" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "note" TEXT,
    "staff_name" TEXT,
    "staff_user_id" TEXT,
    "payment_transaction_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_drawer_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_drawer_events_session_id_idx" ON "cash_drawer_events"("session_id");

-- CreateIndex
CREATE INDEX "cash_drawer_events_payment_transaction_id_idx" ON "cash_drawer_events"("payment_transaction_id");

-- AddForeignKey
ALTER TABLE "cash_drawer_events" ADD CONSTRAINT "cash_drawer_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "cash_drawer_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_drawer_events" ADD CONSTRAINT "cash_drawer_events_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_drawer_events" ADD CONSTRAINT "cash_drawer_events_payment_transaction_id_fkey" FOREIGN KEY ("payment_transaction_id") REFERENCES "payment_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
