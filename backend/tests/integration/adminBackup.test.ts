// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "../../src/app.js";
import { BackupService, type DumpRunner, type RestoreRunner } from "../../src/backup/BackupService.js";
import { setBackupService, resetBackupSubsystem } from "../../src/backup/index.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();
const app = createApp();
let dir: string;
let restoreCalls: { databaseUrl: string; inputPath: string }[];

const staffPassword = "restore-test-password";
let restorerUsername: string;
let unprivilegedUsername: string;

beforeAll(async () => {
  const passwordHash = await hashPassword(staffPassword);
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.DB_RESTORE },
    update: {},
    create: { key: PRIVILEGE_KEYS.DB_RESTORE, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({ data: { name: `Restore Test ${randomUUID()}` } });
  await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

  restorerUsername = `restorer-${randomUUID()}`;
  const restorer = await prisma.staffUser.create({ data: { username: restorerUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: restorer.id, categoryId: category.id } });

  unprivilegedUsername = `unprivileged-${randomUUID()}`;
  await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "freebeer-admin-backup-"));
  restoreCalls = [];

  const runDump: DumpRunner = async ({ outputPath }) => {
    await writeFile(outputPath, "fake pg_dump output");
  };
  const runRestore: RestoreRunner = async (params) => {
    restoreCalls.push(params);
  };

  setBackupService(new BackupService({ backupDir: dir, databaseUrl: "postgresql://test-db", runDump, runRestore }));
});

afterEach(async () => {
  resetBackupSubsystem();
  await rm(dir, { recursive: true, force: true });
});

describe("GET /api/admin/backups", () => {
  it("lists local backups, newest first", async () => {
    const first = await request(app).post("/api/admin/backups").expect(201);
    await new Promise((r) => setTimeout(r, 5));
    const second = await request(app).post("/api/admin/backups").expect(201);

    const res = await request(app).get("/api/admin/backups").expect(200);

    expect(res.body).toHaveLength(2);
    expect(res.body[0].filename).toBe(second.body.filename);
    expect(res.body[1].filename).toBe(first.body.filename);
  });

  it("returns an empty list when nothing has been backed up yet", async () => {
    const res = await request(app).get("/api/admin/backups").expect(200);
    expect(res.body).toEqual([]);
  });
});

describe("POST /api/admin/backups", () => {
  it("triggers an immediate out-of-schedule backup", async () => {
    const res = await request(app).post("/api/admin/backups").expect(201);
    expect(res.body.filename).toMatch(/^pos-backup-.*\.dump$/);
    expect(res.body.sizeBytes).toBeGreaterThan(0);
  });
});

describe("POST /api/admin/restore", () => {
  it("requires confirm: \"RESTORE\" in the body, even with a valid filename and privileged credentials", async () => {
    const created = await request(app).post("/api/admin/backups").expect(201);

    const res = await request(app)
      .post("/api/admin/restore")
      .send({ filename: created.body.filename, staffUsername: restorerUsername, staffPassword })
      .expect(400);

    expect(res.body.error).toMatch(/confirm/i);
    expect(restoreCalls).toHaveLength(0);
  });

  it("restores from an existing backup once confirmed with privileged credentials", async () => {
    const created = await request(app).post("/api/admin/backups").expect(201);

    const res = await request(app)
      .post("/api/admin/restore")
      .send({ filename: created.body.filename, confirm: "RESTORE", staffUsername: restorerUsername, staffPassword })
      .expect(200);

    expect(res.body.restored).toBe(created.body.filename);
    expect(restoreCalls).toHaveLength(1);
    expect(restoreCalls[0].databaseUrl).toBe("postgresql://test-db");
  });

  it("rejects a path-traversal filename with 400, never reaching the restore runner", async () => {
    const res = await request(app)
      .post("/api/admin/restore")
      .send({ filename: "../../etc/passwd", confirm: "RESTORE", staffUsername: restorerUsername, staffPassword })
      .expect(400);

    expect(res.body.error).toBeTruthy();
    expect(restoreCalls).toHaveLength(0);
  });

  it("returns 404 for a well-formed filename that doesn't exist", async () => {
    await request(app)
      .post("/api/admin/restore")
      .send({
        filename: "pos-backup-2020-01-01T00-00-00-000Z.dump",
        confirm: "RESTORE",
        staffUsername: restorerUsername,
        staffPassword,
      })
      .expect(404);
    expect(restoreCalls).toHaveLength(0);
  });

  it("rejects with 401 when no staff credentials are provided at all", async () => {
    const created = await request(app).post("/api/admin/backups").expect(201);

    const res = await request(app)
      .post("/api/admin/restore")
      .send({ filename: created.body.filename, confirm: "RESTORE" })
      .expect(401);

    expect(res.body.error).toMatch(/staffUsername/);
    expect(restoreCalls).toHaveLength(0);
  });

  it("rejects with 403 when the staff member is valid but lacks DB_RESTORE", async () => {
    const created = await request(app).post("/api/admin/backups").expect(201);

    const res = await request(app)
      .post("/api/admin/restore")
      .send({
        filename: created.body.filename,
        confirm: "RESTORE",
        staffUsername: unprivilegedUsername,
        staffPassword,
      })
      .expect(403);

    expect(res.body.error).toMatch(/DB_RESTORE/);
    expect(restoreCalls).toHaveLength(0);
  });

  it("is gated to the staff network, same as every other /api/admin/* route — even with valid privileged credentials", async () => {
    const created = await request(app).post("/api/admin/backups").expect(201);

    await request(app)
      .post("/api/admin/restore")
      .set("X-Forwarded-For", "8.8.8.8")
      .send({ filename: created.body.filename, confirm: "RESTORE", staffUsername: restorerUsername, staffPassword })
      .expect(403);

    expect(restoreCalls).toHaveLength(0);
  });
});
