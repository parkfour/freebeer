// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { createApp } from "../../src/app.js";

const prisma = new PrismaClient();
const app = createApp();

afterAll(async () => {
  await prisma.$disconnect();
});

async function openTab() {
  const res = await request(app).post("/api/tabs").send({ tabName: "Signature Test Tab" }).expect(201);
  return res.body.id as string;
}

describe("POST /api/tabs/:id/signature", () => {
  it("stores a base64-encoded signature tied to the tab", async () => {
    const tabId = await openTab();
    const res = await request(app)
      .post(`/api/tabs/${tabId}/signature`)
      .send({ imageData: Buffer.from("fake ink").toString("base64") })
      .expect(201);
    expect(res.body.id).toBeTruthy();

    const stored = await prisma.signature.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(stored.tabId).toBe(tabId);
    expect(Buffer.from(stored.imageData).toString()).toBe("fake ink");
  });

  it("rejects a missing imageData", async () => {
    const tabId = await openTab();
    await request(app).post(`/api/tabs/${tabId}/signature`).send({}).expect(400);
  });

  it("404s for an unknown tab id", async () => {
    await request(app)
      .post("/api/tabs/00000000-0000-0000-0000-000000000000/signature")
      .send({ imageData: Buffer.from("ink").toString("base64") })
      .expect(404);
  });
});

describe("GET /api/tabs/:id/signatures", () => {
  it("lists a tab's signatures, newest first, base64-encoded", async () => {
    const tabId = await openTab();
    await request(app).post(`/api/tabs/${tabId}/signature`).send({ imageData: Buffer.from("first").toString("base64") }).expect(201);
    await request(app).post(`/api/tabs/${tabId}/signature`).send({ imageData: Buffer.from("second").toString("base64") }).expect(201);

    const res = await request(app).get(`/api/tabs/${tabId}/signatures`).expect(200);
    expect(res.body).toHaveLength(2);
    expect(Buffer.from(res.body[0].imageData, "base64").toString()).toBe("second");
    expect(Buffer.from(res.body[1].imageData, "base64").toString()).toBe("first");
  });

  it("returns an empty array for a tab with no signatures", async () => {
    const tabId = await openTab();
    const res = await request(app).get(`/api/tabs/${tabId}/signatures`).expect(200);
    expect(res.body).toEqual([]);
  });
});
