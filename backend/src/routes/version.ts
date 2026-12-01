// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Router } from "express";

export const versionRouter = Router();

/**
 * Build-time git version/commit, baked into the image as GIT_VERSION/
 * GIT_COMMIT (Dockerfile ARG -> ENV, set from docker-compose.prod.yml's
 * build.args, computed by install.sh via `git describe`/`git rev-parse`
 * — see those files). Neither is set for local `npm run dev`, where
 * there's no meaningful "build" at all — "dev"/"unknown" reflects that
 * honestly rather than showing a stale or misleading value.
 */
versionRouter.get("/", (_req, res) => {
  res.json({
    version: process.env.GIT_VERSION ?? "dev",
    commit: process.env.GIT_COMMIT ?? "unknown",
  });
});
