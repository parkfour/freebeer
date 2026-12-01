-- CreateTable
CREATE TABLE "system_settings" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "theme_preset" TEXT NOT NULL DEFAULT 'toast-dark',
    "layout_preset" TEXT NOT NULL DEFAULT 'toast',
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);
