-- AlterTable
ALTER TABLE "tables" ADD COLUMN     "pos_col" INTEGER,
ADD COLUMN     "pos_row" INTEGER;

-- AlterTable
ALTER TABLE "tabs" ADD COLUMN     "seat_number" INTEGER;

-- CreateTable
CREATE TABLE "seats" (
    "id" TEXT NOT NULL,
    "seat_number" INTEGER NOT NULL,
    "pos_row" INTEGER,
    "pos_col" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seats_seat_number_key" ON "seats"("seat_number");
