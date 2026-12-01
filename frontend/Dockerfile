# Built from the repo ROOT (npm-workspaces monorepo — only the root
# package-lock.json is authoritative; see docker-compose.prod.yml's
# `context: .` for this service). Run as:
#   docker build -f frontend/Dockerfile .
#
# npm ci --workspace frontend scopes the install to just this workspace's
# dependencies (does not pull in the backend's Prisma/Express toolchain).
#
# Build stage uses glibc (not -alpine): Vite 8 bundles the Rust-based
# Rolldown bundler, whose native binding for musl libc doesn't reliably
# resolve from npm's optional-dependency lockfile entries (a known npm
# bug: https://github.com/npm/cli/issues/4828). The production stage below
# is still nginx:alpine — it never runs Node, so this doesn't affect image
# size where it matters.
FROM node:22-slim AS build
WORKDIR /app

# Inert (false) for every normal build — only docker-compose.demo.yml
# ever passes --build-arg VITE_DEMO_MODE=true. Vite only bakes in env
# vars prefixed VITE_ that are present in its own process.env at build
# time, hence ARG-then-ENV rather than just ARG (a bare ARG isn't
# visible to the `npm run build` RUN step's environment).
ARG VITE_DEMO_MODE=false
ENV VITE_DEMO_MODE=${VITE_DEMO_MODE}

COPY package.json package-lock.json ./
COPY frontend ./frontend
RUN npm ci --workspace frontend --include-workspace-root \
 && npm run build --workspace frontend

# --- production stage ----------------------------------------------------
FROM nginx:1.27-alpine AS production

# A .template in /etc/nginx/templates/ is rendered to
# /etc/nginx/conf.d/default.conf at container start by the base image's
# own docker-entrypoint.d/20-envsubst-on-templates.sh, substituting
# ${STAFF_VLAN_CIDR} from the container's actual environment (set it in
# .env.prod — see docker-compose.prod.yml). This ENV is only the
# build-time fallback if that's ever left unset.
ENV STAFF_VLAN_CIDR=192.168.1.0/24
COPY frontend/nginx.conf.template /etc/nginx/templates/default.conf.template
# Shared API locations, included by every server config; rendered next to
# it as conf.d/api-locations.inc (see that file's header).
COPY frontend/nginx.api-locations.inc.template /etc/nginx/templates/api-locations.inc.template
COPY --from=build /app/frontend/dist /usr/share/nginx/html

# Optional TLS mode (docker-compose.tls.yml) — see tls-reload-loop.sh's
# own header comment for why nginx.tls.conf.template lives here instead
# of alongside default.conf.template. Always present in the image, inert
# unless TLS mode's compose override actually invokes the script below.
COPY frontend/nginx.tls.conf.template /etc/nginx/tls-templates/default.conf.template
COPY frontend/tls-reload-loop.sh /usr/local/bin/tls-reload-loop.sh
RUN chmod +x /usr/local/bin/tls-reload-loop.sh

# Optional public-tunnel mode (docker-compose.tunnel.yml) — the narrow,
# read-only surface a Cloudflare Tunnel is allowed to reach, run as a
# second, separate container (pos-frontend-public) from this same image
# rather than pos-frontend itself. No envsubst needed (see
# nginx.public.conf's own header comment), so no runtime rendering step
# either — just copied straight into place, inert unless that container
# actually starts with it.
COPY frontend/nginx.public.conf /etc/nginx/conf.d-public/default.conf

EXPOSE 80 443
# 127.0.0.1, not localhost: this container's /etc/hosts resolves
# "localhost" to ::1 before 127.0.0.1, but nginx only listens on IPv4 —
# wget would try the IPv6 loopback first, get connection refused, and
# report this healthy container as unhealthy.
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1/health >/dev/null || exit 1
