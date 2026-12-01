-- SPDX-FileCopyrightText: 2026 ParkFour, LLC
-- SPDX-License-Identifier: AGPL-3.0-or-later
--
-- The public demo's floor plan: four tables guests can order from and four
-- bar chairs, laid out on the floor-plan grid (rows/cols are 0-based; the
-- editor's grid is 6 rows x 8 cols):
--
--   row 0:  Bar 1  Bar 2  Bar 3  Bar 4      <- the bar
--   row 2:  Table 1       Table 2
--   row 4:  Table 3       Table 4
--
-- Table N's QR token is <token_prefix>-N. nginx's demo-customer redirect
-- sends each visitor to one of these four at random (split_clients in
-- frontend/nginx.demo*.conf.template), so two people trying the demo at
-- once usually land on different tables instead of sharing one tab.
--
-- Idempotent: safe to re-run; it updates tokens and positions in place and
-- never touches tabs. Run with:
--   psql -v ON_ERROR_STOP=1 -v token_prefix=demo-table -f demo-floor-plan.sql

INSERT INTO tables (id, table_number, qr_token, pos_row, pos_col, created_at, updated_at)
VALUES
  (gen_random_uuid(), 1, :'token_prefix' || '-1', 2, 0, now(), now()),
  (gen_random_uuid(), 2, :'token_prefix' || '-2', 2, 2, now(), now()),
  (gen_random_uuid(), 3, :'token_prefix' || '-3', 4, 0, now(), now()),
  (gen_random_uuid(), 4, :'token_prefix' || '-4', 4, 2, now(), now())
ON CONFLICT (table_number) DO UPDATE
  SET qr_token = EXCLUDED.qr_token, pos_row = EXCLUDED.pos_row, pos_col = EXCLUDED.pos_col, updated_at = now();

INSERT INTO seats (id, seat_number, pos_row, pos_col, created_at, updated_at)
VALUES
  (gen_random_uuid(), 1, 0, 0, now(), now()),
  (gen_random_uuid(), 2, 0, 1, now(), now()),
  (gen_random_uuid(), 3, 0, 2, now(), now()),
  (gen_random_uuid(), 4, 0, 3, now(), now())
ON CONFLICT (seat_number) DO UPDATE
  SET pos_row = EXCLUDED.pos_row, pos_col = EXCLUDED.pos_col, updated_at = now();

-- The demo shows the floor map; a fresh database defaults to "just tabs".
INSERT INTO venue_feature_flags (id, floor_plan_enabled, updated_at)
VALUES ('global', true, now())
ON CONFLICT (id) DO UPDATE SET floor_plan_enabled = true, updated_at = now();
