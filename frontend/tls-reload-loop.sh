#!/bin/sh
# SPDX-FileCopyrightText: 2026 ParkFour, LLC
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# TLS-mode entrypoint (docker-compose.tls.yml overrides `command:` to this
# script instead of the image's default `nginx -g "daemon off;"`). Renders
# nginx.tls.conf.template, starts nginx, then reloads it whenever the
# cert-renew service (a separate container, see docker-compose.tls.yml)
# writes a renewed certificate into the shared taproom_certs volume —
# nginx doesn't hot-pick-up a changed cert file on its own, and the two
# containers have no more direct way to signal each other than that
# shared volume (deliberately: no docker.sock access from either).
#
# Baked into the image via COPY, not bind-mounted from the host: a
# relative host bind-mount doesn't survive a Docker-outside-of-Docker CI
# runner (see docker-compose.prod.yml's mosquitto/Dockerfile comment for
# why that specific failure mode is real in this repo, not theoretical).
#
# The base nginx image's own envsubst-on-templates step (and the rest of
# docker-entrypoint.d/) only runs when the container's command is
# literally `nginx`/`nginx-debug` (see /docker-entrypoint.sh's own `if`)
# — since this script is the command instead, that step is skipped
# entirely, and rendering nginx.tls.conf.template (which deliberately
# lives outside /etc/nginx/templates/, so it's never a candidate for that
# step even when it does run) here is the *only* thing that ever
# populates /etc/nginx/conf.d/default.conf in TLS mode. Uses an explicit
# variable list (not bare `envsubst`) so nginx's own $host/$remote_addr/
# $scheme etc. can't accidentally get mangled.
set -e

: "${TLS_DOMAIN:?TLS_DOMAIN must be set}"

# DEMO_DOMAIN_ROOT/DEMO_TABLE_QR_TOKEN are only ever set (and only ever
# appear in the rendered template) for the demo deployment
# (docker-compose.demo.yml, frontend/nginx.demo.conf.template, see
# docs/demo-deployment.md) — listing them here unconditionally is a
# no-op for every other deployment, since nginx.tls.conf.template never
# references them.
envsubst '${STAFF_VLAN_CIDR} ${TLS_DOMAIN} ${DEMO_DOMAIN_ROOT} ${DEMO_TABLE_QR_TOKEN}' \
  < /etc/nginx/tls-templates/default.conf.template \
  > /etc/nginx/conf.d/default.conf
envsubst '${STAFF_VLAN_CIDR}' \
  < /etc/nginx/templates/api-locations.inc.template \
  > /etc/nginx/conf.d/api-locations.inc

CERT_FILE="/certs/certificates/${TLS_DOMAIN}.crt"

nginx -g "daemon off;" &
NGINX_PID=$!

last_mtime=""
while kill -0 "$NGINX_PID" 2>/dev/null; do
  if [ -f "$CERT_FILE" ]; then
    current_mtime=$(stat -c %Y "$CERT_FILE" 2>/dev/null || echo "")
    if [ -n "$last_mtime" ] && [ "$current_mtime" != "$last_mtime" ]; then
      echo "[tls-reload-loop] certificate changed, reloading nginx"
      nginx -s reload
    fi
    last_mtime="$current_mtime"
  fi
  sleep 3600
done

wait "$NGINX_PID"
