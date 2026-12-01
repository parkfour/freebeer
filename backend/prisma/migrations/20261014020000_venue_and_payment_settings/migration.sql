-- Owner-editable venue and payment settings (Manager Settings), replacing
-- the matching .env.prod values once set. See schema.prisma.
CREATE TABLE "venue_settings" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "brewery_name" TEXT,
    "brewery_address" TEXT,
    "printer_ip" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "venue_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "payment_settings" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "provider" TEXT NOT NULL DEFAULT 'MOCK',
    "stripe_secret_key" TEXT,
    "stripe_publishable_key" TEXT,
    "stripe_reader_id" TEXT,
    "square_access_token" TEXT,
    "square_environment" TEXT NOT NULL DEFAULT 'production',
    "square_location_id" TEXT,
    "square_device_id" TEXT,
    "guest_provider" TEXT NOT NULL DEFAULT 'MOCK',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_settings_pkey" PRIMARY KEY ("id")
);
