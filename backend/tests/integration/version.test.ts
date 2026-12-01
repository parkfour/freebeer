// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

describe("GET /api/version", () => {
  const originalVersion = process.env.GIT_VERSION;
  const originalCommit = process.env.GIT_COMMIT;

  afterEach(() => {
    if (originalVersion === undefined) delete process.env.GIT_VERSION;
    else process.env.GIT_VERSION = originalVersion;
    if (originalCommit === undefined) delete process.env.GIT_COMMIT;
    else process.env.GIT_COMMIT = originalCommit;
  });

  it("returns the build-time GIT_VERSION/GIT_COMMIT env vars", async () => {
    process.env.GIT_VERSION = "v0.3.0";
    process.env.GIT_COMMIT = "a1b2c3d";

    const res = await request(app).get("/api/version").expect(200);

    expect(res.body).toEqual({ version: "v0.3.0", commit: "a1b2c3d" });
  });

  it("falls back to dev/unknown when unset — e.g. local `npm run dev`, no real build", async () => {
    delete process.env.GIT_VERSION;
    delete process.env.GIT_COMMIT;

    const res = await request(app).get("/api/version").expect(200);

    expect(res.body).toEqual({ version: "dev", commit: "unknown" });
  });
});
