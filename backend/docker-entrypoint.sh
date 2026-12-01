#!/bin/sh
# SPDX-FileCopyrightText: 2026 ParkFour, LLC
# SPDX-License-Identifier: AGPL-3.0-or-later

set -e

# Starts as root only long enough to hand the backup directory to the
# unprivileged "node" user (an existing install's volume is root-owned),
# then re-runs this script as node, so the app itself never runs as root.
# A USB drive is then written as uid 1000, which matches how desktop
# automount (udisks2) mounts FAT/exFAT sticks for the first user.
if [ "$(id -u)" = "0" ]; then
  BACKUP_DIR="${BACKUP_DIR:-/var/backups/pos}"
  mkdir -p "$BACKUP_DIR"
  chown -R node:node "$BACKUP_DIR"
  exec su-exec node "$0" "$@"
fi

echo "[entrypoint] Applying database migrations..."
npx prisma migrate deploy

echo "[entrypoint] Ensuring baseline data exists (safe no-op on restarts — see prisma/seedIfEmpty.ts)..."
node dist/prisma/seedIfEmpty.js

echo "[entrypoint] Starting server..."
exec node dist/src/index.js
