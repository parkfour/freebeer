-- AlterTable
ALTER TABLE "taps" ADD COLUMN     "final_gravity" DOUBLE PRECISION,
ADD COLUMN     "temperature_c" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "venue_settings" ADD COLUMN     "scale_wifi_password" TEXT,
ADD COLUMN     "scale_wifi_ssid" TEXT;

-- CreateTable
CREATE TABLE "scales" (
    "id" TEXT NOT NULL,
    "tap_number" INTEGER,
    "mac_address" TEXT NOT NULL,
    "hardware_spec" TEXT,
    "firmware_version" TEXT NOT NULL DEFAULT '1.0.0',
    "ip_address" TEXT,
    "boot_reason" TEXT,
    "rssi" INTEGER,
    "last_seen_at" TIMESTAMP(3),
    "last_weight_lbs" DOUBLE PRECISION,
    "calibration_factor" DOUBLE PRECISION NOT NULL DEFAULT 2280.0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scales_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "scales_tap_number_key" ON "scales"("tap_number");

-- CreateIndex
CREATE UNIQUE INDEX "scales_mac_address_key" ON "scales"("mac_address");
