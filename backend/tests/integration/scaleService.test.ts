// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";
import { processScaleReading } from "../../src/services/scaleTelemetryService.js";

const prisma = new PrismaClient();
const app = createApp();

const staffPassword = "scale-service-test-pass";
let managerUsername: string;

function creds() {
  return { staffUsername: managerUsername, staffPassword };
}

function randomTapNumber(): number {
  return 850000 + Math.floor(Math.random() * 90000);
}

beforeAll(async () => {
  const privilege = await prisma.privilege.upsert({
    where: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS },
    update: {},
    create: { key: PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS, description: "test" },
  });
  const category = await prisma.privilegeCategory.create({
    data: { name: `Scale Test ${randomUUID()}` },
  });
  await prisma.privilegeCategoryPrivilege.create({
    data: { categoryId: category.id, privilegeId: privilege.id },
  });
  managerUsername = `scale-manager-${randomUUID()}`;
  const manager = await prisma.staffUser.create({
    data: { username: managerUsername, passwordHash: await hashPassword(staffPassword) },
  });
  await prisma.staffUserCategory.create({
    data: { staffUserId: manager.id, categoryId: category.id },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Scale Announce & Management API", () => {
  it("allows an ESP32 to announce its boot configuration to /api/scales/announce with no credentials", async () => {
    const testMac = `24:6F:28:${randomUUID().slice(0, 8).toUpperCase()}`;
    const tapNumber = randomTapNumber();

    // Create a matching tap with final gravity and temperature
    const tap = await prisma.tap.create({
      data: {
        tapNumber,
        beerName: "Hazy IPA",
        style: "IPA",
        abv: 6.8,
        kegCapacityOz: 1984,
        remainingOz: 1984,
        tareWeightLbs: 30,
        finalGravity: 1.018,
        temperatureC: 2.5,
      },
    });

    const res = await request(app)
      .post("/api/scales/announce")
      .send({
        mac: testMac,
        ip: "192.168.1.155",
        chip: "ESP32-D0WDQ6",
        flashMb: 4,
        firmwareVersion: "1.0.0",
        tapNumber,
        bootReason: "POWERON_RESET",
        rssi: -55,
      });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.tapNumber).toBe(tapNumber);
    expect(res.body.firmwareVersion).toBe("1.0.0");

    // Verify it was stored in the database
    const scale = await prisma.scale.findUnique({ where: { macAddress: testMac } });
    expect(scale).not.toBeNull();
    expect(scale?.ipAddress).toBe("192.168.1.155");
    expect(scale?.hardwareSpec).toBe("ESP32-D0WDQ6 (4MB)");
    expect(scale?.bootReason).toBe("POWERON_RESET");
    expect(scale?.rssi).toBe(-55);
    expect(scale?.tapNumber).toBe(tapNumber);

    // List scales in admin view and verify paired tap details
    const listRes = await request(app)
      .get("/api/admin/scales")
      .set("X-Forwarded-For", "127.0.0.1");

    expect(listRes.status).toBe(200);
    const listed = listRes.body.find((s: { macAddress: string }) => s.macAddress === testMac);
    expect(listed).toBeDefined();
    expect(listed.tap?.beerName).toBe("Hazy IPA");
    expect(listed.tap?.finalGravity).toBe(1.018);
    expect(listed.tap?.temperatureC).toBe(2.5);

    // Clean up
    await prisma.scale.delete({ where: { id: scale!.id } });
    await prisma.tap.delete({ where: { id: tap.id } });
  });

  it("reassigns tap cleanly when another scale announces the same tapNumber", async () => {
    const mac1 = `24:6F:28:11:22:${randomUUID().slice(0, 2).toUpperCase()}`;
    const mac2 = `24:6F:28:33:44:${randomUUID().slice(0, 2).toUpperCase()}`;
    const tapNumber = randomTapNumber();

    await request(app).post("/api/scales/announce").send({ mac: mac1, tapNumber });
    let s1 = await prisma.scale.findUnique({ where: { macAddress: mac1 } });
    expect(s1?.tapNumber).toBe(tapNumber);

    // Second scale announces the same tap number (e.g. scale hardware was swapped out)
    await request(app).post("/api/scales/announce").send({ mac: mac2, tapNumber });
    s1 = await prisma.scale.findUnique({ where: { macAddress: mac1 } });
    const s2 = await prisma.scale.findUnique({ where: { macAddress: mac2 } });

    expect(s1?.tapNumber).toBeNull();
    expect(s2?.tapNumber).toBe(tapNumber);

    await prisma.scale.deleteMany({ where: { macAddress: { in: [mac1, mac2] } } });
  });

  it("only accepts announcements from the staff network", async () => {
    await request(app)
      .post("/api/scales/announce")
      .set("X-Forwarded-For", "8.8.8.8")
      .send({ mac: "24:6F:28:00:00:01", tapNumber: randomTapNumber() })
      .expect(403);
    expect(await prisma.scale.findUnique({ where: { macAddress: "24:6F:28:00:00:01" } })).toBeNull();
  });

  it("never returns the scales' Wi-Fi password without a manager login", async () => {
    await request(app)
      .patch("/api/admin/scales/wifi")
      .send({ ssid: "Taproom Staff", password: "hunter2-wifi", ...creds() })
      .expect(200);

    const summary = await request(app).get("/api/admin/scales/wifi").expect(200);
    expect(summary.body).toEqual({ ssid: "Taproom Staff", hasPassword: true });

    await request(app).post("/api/admin/scales/wifi/credentials").send({}).expect(401);
    const full = await request(app).post("/api/admin/scales/wifi/credentials").send(creds()).expect(200);
    expect(full.body).toEqual({ ssid: "Taproom Staff", password: "hunter2-wifi" });

    // A blank password field keeps the saved one.
    await request(app).patch("/api/admin/scales/wifi").send({ ssid: "Taproom Staff 2", password: "", ...creds() }).expect(200);
    const kept = await request(app).post("/api/admin/scales/wifi/credentials").send(creds()).expect(200);
    expect(kept.body).toEqual({ ssid: "Taproom Staff 2", password: "hunter2-wifi" });

    await prisma.venueSettings.update({ where: { id: "global" }, data: { scaleWifiSsid: null, scaleWifiPassword: null } });
  });

  it("updates scale lastWeightLbs and calculates precision volume using FG and Temp on scale telemetry", async () => {
    const tapNumber = randomTapNumber();
    const testMac = `24:6F:28:AA:BB:${randomUUID().slice(0, 2).toUpperCase()}`;

    const tap = await prisma.tap.create({
      data: {
        tapNumber,
        beerName: "Imperial Stout",
        style: "Stout",
        abv: 10.5,
        kegCapacityOz: 1984,
        remainingOz: 1984,
        tareWeightLbs: 30,
        finalGravity: 1.030, // Dense beer
        temperatureC: 2.0,   // Cold draught
      },
    });

    await prisma.scale.create({
      data: {
        macAddress: testMac,
        tapNumber,
        firmwareVersion: "1.0.0",
      },
    });

    // Simulate 100 lbs of liquid on top of 30 lb tare (gross = 130 lbs)
    await processScaleReading({
      tapId: tapNumber,
      grossWeightLbs: 130,
      timestamp: Math.floor(Date.now() / 1000),
      mac: testMac,
    });

    // Tap volume should reflect the physical density (fewer fl oz per lb than pure water)
    const updatedTap = await prisma.tap.findUniqueOrThrow({ where: { id: tap.id } });
    // Water would be 100 * 15.34 = 1534 oz
    // Dense stout at 1.030 is ~1489 oz (45 oz discrepancy without density formula!)
    expect(updatedTap.remainingOz).toBeLessThan(1530);
    expect(updatedTap.remainingOz).toBeCloseTo(1489.1, 0);

    // Associated scale should have its lastWeightLbs updated
    const updatedScale = await prisma.scale.findUniqueOrThrow({ where: { macAddress: testMac } });
    expect(updatedScale.lastWeightLbs).toBe(130);
    expect(updatedScale.lastSeenAt).not.toBeNull();

    await prisma.scale.delete({ where: { macAddress: testMac } });
    await prisma.tap.delete({ where: { id: tap.id } });
  });
});
