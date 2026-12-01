-- Enforce "at most one OPEN cash drawer session at a time" at the
-- database level, not just the service-layer check-then-create in
-- cashDrawerSessionService.openSession. A Postgres partial unique index
-- has no schema.prisma representation, so this is a raw, hand-authored
-- migration with no matching schema.prisma change -- Prisma's diff
-- engine only tracks constructs it can express, so this index is safely
-- left alone by future `prisma migrate dev`/`diff` runs.
CREATE UNIQUE INDEX "cash_drawer_sessions_one_open_idx" ON "cash_drawer_sessions" ("status") WHERE "status" = 'OPEN';
