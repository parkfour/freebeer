#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ParkFour, LLC
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Resets the public demo deployment (docs/demo-deployment.md) to a
# clean base state: stops the stack, destroys the Postgres data volume
# (so the next boot's DB is genuinely empty), brings everything back up
# (pos-backend's own entrypoint runs `prisma migrate deploy` then
# seedIfEmpty.ts — an empty DB means that's a full reseed, not a no-op —
# and re-creates the fixed OWNER_USERNAME/OWNER_PASSWORD account since
# zero StaffUser rows exist right after), then seeds one fixed demo
# table so demo-customer.<root> always redirects to the same stable
# guest-ordering URL.
#
# Meant to be run by cron on the VPS itself (see docs/demo-deployment.md
# step 6 for the exact crontab line) — not part of the app's own test
# suite or CI, and not meant to be run against a real venue's stack
# (there is no base-config-reset concept for a real deployment; this
# script only exists because the demo deliberately has one).
#
# Works against either demo topology docs/demo-deployment.md describes —
# set DEMO_TOPOLOGY=tls (own TLS, a plain public VPS; the default, for
# backward compatibility) or DEMO_TOPOLOGY=origin (behind an
# externally-managed reverse proxy) in .env.demo to pick which.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Both topologies land on the same Compose project name ("taproom-demo",
# set in both docker-compose.demo.yml and docker-compose.demo-origin.yml)
# and the same service/container names (from docker-compose.prod.yml),
# so only the file list below needs to differ — everything after this
# block (volume name, container name, table-seed SQL) is topology-agnostic.
DEMO_TOPOLOGY="$(grep -E '^DEMO_TOPOLOGY=' .env.demo | cut -d= -f2- || echo tls)"
case "$DEMO_TOPOLOGY" in
  origin)
    COMPOSE=(docker compose -f docker-compose.prod.yml -f docker-compose.demo-origin.yml --env-file .env.demo)
    ;;
  tls|"")
    COMPOSE=(docker compose -f docker-compose.prod.yml -f docker-compose.tls.yml -f docker-compose.demo.yml --env-file .env.demo)
    ;;
  *)
    echo "Unknown DEMO_TOPOLOGY '${DEMO_TOPOLOGY}' in .env.demo — expected 'tls' or 'origin'." >&2
    exit 1
    ;;
esac
LOG_PREFIX="[reset-demo $(date -u +%Y-%m-%dT%H:%M:%SZ)]"

echo "$LOG_PREFIX Stopping the demo stack..."
"${COMPOSE[@]}" down

echo "$LOG_PREFIX Destroying the Postgres data volume (taproom-demo_taproom_pg_data)..."
docker volume rm taproom-demo_taproom_pg_data 2>&1 || echo "$LOG_PREFIX (volume already gone, continuing)"

echo "$LOG_PREFIX Bringing the stack back up — fresh migrate + full reseed on the now-empty DB..."
"${COMPOSE[@]}" up -d

echo "$LOG_PREFIX Waiting for pos-backend to report healthy..."
for _ in $(seq 1 30); do
  status="$(docker inspect --format='{{.State.Health.Status}}' "$("${COMPOSE[@]}" ps -q pos-backend)" 2>/dev/null || echo "starting")"
  if [ "$status" = "healthy" ]; then
    break
  fi
  sleep 2
done
if [ "$status" != "healthy" ]; then
  echo "$LOG_PREFIX WARNING: pos-backend did not report healthy in time — check 'docker compose logs pos-backend' by hand." >&2
fi

# Read DEMO_TABLE_QR_TOKEN from .env.demo rather than hardcoding —
# stays in sync with the prefix nginx.demo*.conf.template's redirect
# picks tables from.
DEMO_TABLE_QR_TOKEN="$(grep -E '^DEMO_TABLE_QR_TOKEN=' .env.demo | cut -d= -f2- || echo demo-table)"

echo "$LOG_PREFIX Seeding the demo floor plan (4 tables, qr_token=${DEMO_TABLE_QR_TOKEN}-1..4, and 4 bar seats)..."
"${COMPOSE[@]}" exec -T postgres psql -U freebeer -d freebeer -v ON_ERROR_STOP=1 \
  -v token_prefix="${DEMO_TABLE_QR_TOKEN}" < scripts/demo-floor-plan.sql

echo "$LOG_PREFIX Done. Demo reset to base configuration."
