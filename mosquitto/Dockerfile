# SPDX-FileCopyrightText: 2026 ParkFour, LLC
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Bakes mosquitto.conf into the image rather than bind-mounting it from
# the host at `docker compose up` time. A relative host-path bind mount
# (the old `./mosquitto/mosquitto.conf:/mosquitto/config/mosquitto.conf`)
# only works when the process invoking `docker compose` and the Docker
# daemon actually satisfying the mount share the same filesystem — not
# true on a Docker-outside-of-Docker CI runner (Gitea act_runner's Docker
# executor), where compose runs inside a job container but the mount is
# resolved by the *host* daemon against a host path that was never
# populated with the checkout. The result: the host daemon silently
# auto-creates an empty directory at that path instead of erroring, and
# mosquitto starts with a directory where its config file should be and
# fails its healthcheck — every run, no matter how many times the stray
# directory is deleted before the next one, since it's re-created fresh
# each time. Baking the file into the image sidesteps this entirely:
# `docker build`'s context is streamed over the Docker API, not resolved
# as a host bind-mount path, so it works identically in CI and on a real
# bare-metal deploy.
FROM eclipse-mosquitto:2
COPY mosquitto.conf /mosquitto/config/mosquitto.conf
