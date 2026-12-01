-- Existing installs keep the floor map they already use; new installs start with "just tabs".
ALTER TABLE "venue_feature_flags" ADD COLUMN "floor_plan_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "venue_feature_flags" ALTER COLUMN "floor_plan_enabled" SET DEFAULT false;
