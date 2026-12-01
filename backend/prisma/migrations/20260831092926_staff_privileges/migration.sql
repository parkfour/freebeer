-- CreateTable
CREATE TABLE "staff_users" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privileges" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "privileges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privilege_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "privilege_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privilege_category_privileges" (
    "id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,
    "privilege_id" TEXT NOT NULL,

    CONSTRAINT "privilege_category_privileges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_user_categories" (
    "id" TEXT NOT NULL,
    "staff_user_id" TEXT NOT NULL,
    "category_id" TEXT NOT NULL,

    CONSTRAINT "staff_user_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "privileged_action_log" (
    "id" TEXT NOT NULL,
    "staff_user_id" TEXT NOT NULL,
    "privilege_key" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "success" BOOLEAN NOT NULL,
    "detail" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "privileged_action_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_username_key" ON "staff_users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "privileges_key_key" ON "privileges"("key");

-- CreateIndex
CREATE UNIQUE INDEX "privilege_categories_name_key" ON "privilege_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "privilege_category_privileges_category_id_privilege_id_key" ON "privilege_category_privileges"("category_id", "privilege_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_user_categories_staff_user_id_category_id_key" ON "staff_user_categories"("staff_user_id", "category_id");

-- CreateIndex
CREATE INDEX "privileged_action_log_staff_user_id_idx" ON "privileged_action_log"("staff_user_id");

-- AddForeignKey
ALTER TABLE "privilege_category_privileges" ADD CONSTRAINT "privilege_category_privileges_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "privilege_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privilege_category_privileges" ADD CONSTRAINT "privilege_category_privileges_privilege_id_fkey" FOREIGN KEY ("privilege_id") REFERENCES "privileges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_user_categories" ADD CONSTRAINT "staff_user_categories_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_user_categories" ADD CONSTRAINT "staff_user_categories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "privilege_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privileged_action_log" ADD CONSTRAINT "privileged_action_log_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
