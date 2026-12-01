// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "cash-drawer-test-password";
let managerUsername: string;
let unprivilegedUsername: string;

beforeAll(async () => {
  // CashDrawerConfig is a real, persistent singleton row (fixed id
  // "global") in the shared test database — unlike most fixtures in this
  // suite, it isn't randomized per test file, so a prior run (or a
  // differently-ordered run of the full suite) can leave it mutated.
  // Reset it here so "the default config" below is actually deterministic.
  await prisma.cashDrawerConfig.deleteMany();

  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_CASH_DRAWER },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_CASH_DRAWER, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Cash Drawer Admin Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

  managerUsername = `cash-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({ data: { username: managerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: manager.id, categoryId: category.id } });

  unprivilegedUsername = `cash-unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/admin/cash-drawer/config", () => {
  it("lazily creates and returns the default config, plus the preset catalog", async () => {
    const res = await request(app).get("/api/admin/cash-drawer/config").expect(200);
    expect(res.body.config.id).toBe("global");
    expect(res.body.config.configured).toBe(false);
    expect(res.body.presets.length).toBeGreaterThan(0);
    expect(res.body.presets.map((p: { modelName: string }) => p.modelName)).toContain("GENERIC");
  });
});

describe("PATCH /api/admin/cash-drawer/config", () => {
  it("applies a catalog preset by model name", async () => {
    const res = await request(app)
      .patch("/api/admin/cash-drawer/config")
      .send({ modelName: "STAR_CD3", staffUsername: managerUsername, staffPassword })
      .expect(200);

    expect(res.body.modelName).toBe("STAR_CD3");
    expect(res.body.pulsePin).toBe(0);
    expect(res.body.pulseOnMs).toBe(50);
    expect(res.body.pulseOffMs).toBe(200);
    expect(res.body.configured).toBe(true);
  });

  it("accepts a manual pulse config and clears modelName", async () => {
    const res = await request(app)
      .patch("/api/admin/cash-drawer/config")
      .send({ pulsePin: 1, pulseOnMs: 40, pulseOffMs: 80, staffUsername: managerUsername, staffPassword })
      .expect(200);

    expect(res.body.modelName).toBeNull();
    expect(res.body.pulsePin).toBe(1);
    expect(res.body.pulseOnMs).toBe(40);
    expect(res.body.pulseOffMs).toBe(80);
  });

  it("rejects providing both a model name and manual pulse fields", async () => {
    const res = await request(app)
      .patch("/api/admin/cash-drawer/config")
      .send({ modelName: "GENERIC", pulsePin: 0, staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/not both/);
  });

  it("rejects an unknown model name", async () => {
    const res = await request(app)
      .patch("/api/admin/cash-drawer/config")
      .send({ modelName: "NOT_A_REAL_DRAWER", staffUsername: managerUsername, staffPassword })
      .expect(400);
    expect(res.body.error).toMatch(/Unknown cash drawer model/);
  });

  it("rejects without MANAGE_CASH_DRAWER", async () => {
    await request(app)
      .patch("/api/admin/cash-drawer/config")
      .send({ modelName: "GENERIC", staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });

  it("rejects with no staff credentials at all", async () => {
    await request(app).patch("/api/admin/cash-drawer/config").send({ modelName: "GENERIC" }).expect(401);
  });
});

describe("POST /api/admin/cash-drawer/test-kick", () => {
  it("attempts the configured pulse and reports the outcome without throwing (no real printer in CI)", async () => {
    const res = await request(app)
      .post("/api/admin/cash-drawer/test-kick")
      .send({ staffUsername: managerUsername, staffPassword })
      .expect(200);
    expect(typeof res.body.kicked).toBe("boolean");
  });

  it("rejects without MANAGE_CASH_DRAWER", async () => {
    await request(app)
      .post("/api/admin/cash-drawer/test-kick")
      .send({ staffUsername: unprivilegedUsername, staffPassword })
      .expect(403);
  });
});
