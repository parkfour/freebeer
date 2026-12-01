# Built from the repo ROOT (this is an npm-workspaces monorepo — only the
# root package-lock.json is authoritative; see docker-compose.prod.yml's
# `context: .` for this service). Run as:
#   docker build -f backend/Dockerfile .
#
# npm ci --workspace backend scopes the install to just this workspace's
# dependencies (verified: it does NOT pull in the frontend's React/Vite/
# Tailwind toolchain), keeping this image lean. Steps after the expensive
# npm ci are chained into a single RUN/COPY where possible — some storage
# drivers (notably `vfs`, used when overlay2 isn't available) snapshot the
# *entire* filesystem on every instruction, so fewer post-install layers
# meaningfully reduces build-time disk usage.

# --- build stage --------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY backend/prisma ./backend/prisma
COPY backend/tsconfig.json backend/prisma.config.ts ./backend/
COPY backend/src ./backend/src
RUN npm ci --workspace backend --include-workspace-root \
 && npm run prisma:generate --workspace backend \
 && npm run build --workspace backend

# --- production stage ----------------------------------------------------
FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production

# Baked in at build time from the host's git state (see
# docker-compose.prod.yml's build.args and install.sh, which computes
# these via `git describe`/`git rev-parse` before invoking `docker
# compose build`) — .git itself is excluded from the build context
# (.dockerignore) so this can't be computed from inside the Dockerfile.
# Exposed at runtime via GET /api/version (routes/version.ts). Defaults
# below only matter for a manual `docker build` with no --build-arg.
ARG GIT_VERSION=dev
ARG GIT_COMMIT=unknown
ENV GIT_VERSION=$GIT_VERSION
ENV GIT_COMMIT=$GIT_COMMIT

# postgresql16-client provides pg_dump/pg_restore (backup/index.ts,
# Phase 4) — version-matched to the postgres:16-alpine server image in
# docker-compose.prod.yml. Not needed for the app to start; only for the
# hourly-backup/restore subsystem to actually work rather than fail at
# the first scheduled run.
# su-exec: docker-entrypoint.sh drops from root to the "node" user after
# fixing the backup volume's ownership (see that script).
RUN apk add --no-cache postgresql16-client su-exec

# Schema copied before `npm ci` so the explicit `prisma generate` below
# generates its query engine against *this* image's platform (musl/alpine).
# `@prisma/client`'s own postinstall hook does NOT reliably do this on its
# own with a prisma.config.ts-based project — it silently leaves the
# placeholder stub files that ship inside the package (which throw "did
# not initialize yet" at runtime) rather than the real generated client,
# so generation has to be called explicitly rather than assumed.
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY backend/prisma ./backend/prisma
COPY backend/prisma.config.ts ./backend/prisma.config.ts
COPY backend/docker-entrypoint.sh ./backend/docker-entrypoint.sh
RUN npm ci --workspace backend --include-workspace-root --omit=dev \
 && npm run prisma:generate --workspace backend \
 && chmod +x ./backend/docker-entrypoint.sh

COPY --from=build /app/backend/dist ./backend/dist
# Keg-scale firmware for over-the-air updates (routes/scales.ts serves
# hardware/firmware/esp32-scale.bin). Only the README is in git; a .bin
# you build is picked up on the next `scripts/start-stack.sh --build`.
COPY hardware/firmware ./backend/hardware/firmware

WORKDIR /app/backend
EXPOSE 4000
ENTRYPOINT ["./docker-entrypoint.sh"]
