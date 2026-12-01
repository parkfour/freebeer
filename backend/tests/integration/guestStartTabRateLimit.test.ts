// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { startTabRateLimitStore } from "../../src/routes/guest.js";

const prisma = new PrismaClient();
const app = createApp();

let tableNumberCounter = 800000 + Math.floor(Math.random() * 100000);

async function newTableToken(): Promise<string> {
  const table = await prisma.table.create({
    data: { tableNumber: tableNumberCounter++, qrToken: randomUUID() },
  });
  return table.qrToken;
}

describe("start-a-tab rate limiting", () => {
  beforeEach(() => {
    startTabRateLimitStore.resetAll();
  });

  afterAll(async () => {
    startTabRateLimitStore.resetAll();
    await prisma.$disconnect();
  });

  it("blocks with 429 once the limit is exceeded, and other guest routes stay unaffected", async () => {
    // The limit is 20 per 10 minutes per IP — this endpoint specifically,
    // because it's the one write reachable purely from a guessed/scanned
    // QR token (see the comment on startTabRateLimit in guest.ts).
    for (let i = 0; i < 20; i++) {
      const token = await newTableToken();
      await request(app).post(`/api/guest/tables/${token}/tab`).send({ tabName: `Guest ${i}` }).expect(201);
    }

    const token = await newTableToken();
    const res = await request(app)
      .post(`/api/guest/tables/${token}/tab`)
      .send({ tabName: "One too many" })
      .expect(429);
    expect(res.body.error).toMatch(/too many/i);

    // The read-only lookup on the same table isn't rate-limited at all —
    // only the write that creates something is.
    await request(app).get(`/api/guest/tables/${token}/tab`).expect(200);
  });
});
