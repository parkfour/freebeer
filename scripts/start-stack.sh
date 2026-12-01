#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ParkFour, LLC
# SPDX-License-Identifier: AGPL-3.0-or-later

# Starts (or, with "down", stops) the taproom stack with whichever optional
# layers .env.prod turns on: HTTPS when TLS_DOMAIN is set, the public tap
# list when CLOUDFLARE_TUNNEL_TOKEN is set. install.sh and the boot service
# (systemd / launchd) both run this, so a reboot brings back exactly what
# was running.
#
#   scripts/start-stack.sh            # up -d
#   scripts/start-stack.sh --build    # up -d --build
#   scripts/start-stack.sh down
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$REPO_DIR/.env.prod"
cd "$REPO_DIR"

files=(-f docker-compose.prod.yml)
grep -q '^TLS_DOMAIN=.' "$ENV_FILE" && files+=(-f docker-compose.tls.yml)
grep -q '^CLOUDFLARE_TUNNEL_TOKEN=.' "$ENV_FILE" && files+=(-f docker-compose.tunnel.yml)

if [ "${1:-}" = "down" ]; then
  exec docker compose "${files[@]}" --env-file "$ENV_FILE" down
fi
exec docker compose "${files[@]}" --env-file "$ENV_FILE" up -d "$@"
