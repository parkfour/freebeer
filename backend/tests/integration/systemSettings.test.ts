// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { io as ioClient, type Socket } from "socket.io-client";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { buildServer } from "../../src/createServer.js";
import { SOCKET_EVENTS } from "../../src/sockets/io.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";

const prisma = new PrismaClient();

describe("Phase 3.7: venue-wide UI settings (theme/layout)", () => {
  let app: ReturnType<typeof buildServer>["app"];
  let httpServer: ReturnType<typeof buildServer>["httpServer"];
  let baseUrl: string;
  let clientSocket: Socket;

  const staffPassword = "test-password";
  let staffUsername: string;
  let unprivilegedUsername: string;

  beforeAll(async () => {
    const built = buildServer();
    app = built.app;
    httpServer = built.httpServer;
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const port = (httpServer.address() as AddressInfo).port;
    baseUrl = `http://localhost:${port}`;

    const passwordHash = await hashPassword(staffPassword);
    const privilege = await prisma.privilege.upsert({
      where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
      update: {},
      create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
    });
    const category = await prisma.privilegeCategory.create({ data: { name: `Settings Test ${randomUUID()}` } });
    await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });

    staffUsername = `staff-${randomUUID()}`;
    const staffUser = await prisma.staffUser.create({ data: { username: staffUsername, passwordHash } });
    await prisma.staffUserCategory.create({ data: { staffUserId: staffUser.id, categoryId: category.id } });

    unprivilegedUsername = `unprivileged-${randomUUID()}`;
    await prisma.staffUser.create({ data: { username: unprivilegedUsername, passwordHash } });
  });

  afterAll(async () => {
    await prisma.systemSettings.deleteMany();
    await prisma.$disconnect();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  beforeEach(async () => {
    await prisma.systemSettings.deleteMany();
    clientSocket = ioClient(baseUrl, { transports: ["websocket"], forceNew: true });
    await new Promise<void>((resolve) => clientSocket.on("connect", () => resolve()));
  });

  afterEach(() => {
    clientSocket.disconnect();
  });

  describe("GET /api/admin/settings", () => {
    it("lazily creates and returns the default venue settings on first read", async () => {
      const res = await request(app).get("/api/admin/settings").expect(200);
      expect(res.body.themePreset).toBe("toast-dark");
      expect(res.body.layoutPreset).toBe("toast");

      // A second read returns the same singleton row, not a second one.
      await request(app).get("/api/admin/settings").expect(200);
      expect(await prisma.systemSettings.count()).toBe(1);
    });

    it("stays reachable from an IP outside the staff network — the regression this route was specifically fixed for: every guest phone reads this to know the current theme", async () => {
      await request(app).get("/api/admin/settings").set("X-Forwarded-For", "8.8.8.8").expect(200);
    });
  });

  describe("PATCH /api/admin/settings", () => {
    it("updates the theme preset and persists it, given valid staff credentials with MANAGE_ADMIN_SETTINGS", async () => {
      const res = await request(app)
        .patch("/api/admin/settings")
        .send({ themePreset: "square-light", staffUsername, staffPassword })
        .expect(200);
      expect(res.body.themePreset).toBe("square-light");
      expect(res.body.layoutPreset).toBe("toast"); // untouched

      const persisted = await prisma.systemSettings.findUniqueOrThrow({ where: { id: "global" } });
      expect(persisted.themePreset).toBe("square-light");
    });

    it("rejects the request with 401 when no staff credentials are provided at all", async () => {
      const res = await request(app).patch("/api/admin/settings").send({ themePreset: "square-light" }).expect(401);
      expect(res.body.error).toMatch(/staffUsername/);
      expect(await prisma.systemSettings.count()).toBe(0);
    });

    it("rejects the request with 403 when the staff member is valid but lacks MANAGE_ADMIN_SETTINGS", async () => {
      const res = await request(app)
        .patch("/api/admin/settings")
        .send({ themePreset: "square-light", staffUsername: unprivilegedUsername, staffPassword })
        .expect(403);
      expect(res.body.error).toMatch(/MANAGE_ADMIN_SETTINGS/);
    });

    it("rejects an unknown theme preset without writing anything", async () => {
      const res = await request(app)
        .patch("/api/admin/settings")
        .send({ themePreset: "nonexistent-theme", staffUsername, staffPassword })
        .expect(400);
      expect(res.body.error).toMatch(/Unknown theme preset/);
    });

    it("rejects an unknown layout preset", async () => {
      await request(app)
        .patch("/api/admin/settings")
        .send({ layoutPreset: "nonexistent-layout", staffUsername, staffPassword })
        .expect(400);
    });

    it("rejects an empty update", async () => {
      await request(app).patch("/api/admin/settings").send({ staffUsername, staffPassword }).expect(400);
    });

    it("emits system_config_updated to every connected client, including the one that made the change", async () => {
      const eventPromise = new Promise<any>((resolve) => {
        clientSocket.on(SOCKET_EVENTS.SYSTEM_CONFIG_UPDATED, resolve);
      });

      const res = await request(app)
        .patch("/api/admin/settings")
        .send({ themePreset: "clover-tactile", layoutPreset: "square", staffUsername, staffPassword })
        .expect(200);

      const payload = await eventPromise;
      expect(payload.themePreset).toBe("clover-tactile");
      expect(payload.layoutPreset).toBe("square");
      expect(payload).toEqual(res.body);
    });

    it("broadcasts to a second, unrelated connected client too — proving venue-wide sync, not just an echo to the caller", async () => {
      const secondClient = ioClient(baseUrl, { transports: ["websocket"], forceNew: true });
      await new Promise<void>((resolve) => secondClient.on("connect", () => resolve()));

      const eventPromise = new Promise<any>((resolve) => {
        secondClient.on(SOCKET_EVENTS.SYSTEM_CONFIG_UPDATED, resolve);
      });

      await request(app)
        .patch("/api/admin/settings")
        .send({ themePreset: "square-light", staffUsername, staffPassword })
        .expect(200);

      const payload = await eventPromise;
      expect(payload.themePreset).toBe("square-light");
      secondClient.disconnect();
    });
  });

  describe("staff-network-only gating on PATCH", () => {
    it("rejects a PATCH whose forwarded client address is outside the staff network, with 403 — and writes nothing, even with valid privileged credentials", async () => {
      const before = await prisma.systemSettings.count();

      const res = await request(app)
        .patch("/api/admin/settings")
        .set("X-Forwarded-For", "8.8.8.8") // a public IP, standing in for a guest-VLAN or internet source
        .send({ themePreset: "square-light", staffUsername, staffPassword })
        .expect(403);

      expect(res.body.error).toMatch(/staff network/i);
      expect(await prisma.systemSettings.count()).toBe(before);
    });

    it("allows a PATCH from a forwarded address that IS inside the staff/private network, with valid credentials", async () => {
      await request(app)
        .patch("/api/admin/settings")
        .set("X-Forwarded-For", "192.168.1.50")
        .send({ themePreset: "square-light", staffUsername, staffPassword })
        .expect(200);
    });
  });
});
