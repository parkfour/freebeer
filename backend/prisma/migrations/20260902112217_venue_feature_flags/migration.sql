-- CreateTable
CREATE TABLE "venue_feature_flags" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "table_service_enabled" BOOLEAN NOT NULL DEFAULT true,
    "at_table_ordering_enabled" BOOLEAN NOT NULL DEFAULT true,
    "kitchen_enabled" BOOLEAN NOT NULL DEFAULT true,
    "kitchen_ticket_mode" TEXT NOT NULL DEFAULT 'TABLET',
    "kitchen_printer_ip" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "venue_feature_flags_pkey" PRIMARY KEY ("id")
);
