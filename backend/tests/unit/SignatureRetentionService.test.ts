// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll, afterEach } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { SignatureRetentionService } from "../../src/signatures/SignatureRetentionService.js";

const prisma = new PrismaClient();

async function makeTab() {
  return prisma.tab.create({ data: { tabName: `Retention Test ${randomUUID()}` } });
}

async function makeSignature(tabId: string, createdAt: Date) {
  return prisma.signature.create({
    data: { tabId, imageData: Buffer.from("ink"), createdAt },
  });
}

afterEach(async () => {
  // Real, persistent singleton row — reset so this file's retention-days
  // assertions are deterministic regardless of what a prior file left.
  // Signatures too — a purge test's deletion counts must only reflect
  // rows this test itself created, not another test's leftovers.
  await prisma.venueFeatureFlags.deleteMany();
  await prisma.signature.deleteMany();
});

afterAll(async () => {
  await prisma.venueFeatureFlags.deleteMany();
  await prisma.signature.deleteMany();
  await prisma.$disconnect();
});

describe("SignatureRetentionService.purgeExpired", () => {
  it("deletes only signatures older than the venue's current retention window", async () => {
    await prisma.venueFeatureFlags.upsert({
      where: { id: "global" },
      update: { signatureRetentionDays: 30 },
      create: { id: "global", signatureRetentionDays: 30 },
    });
    const tab = await makeTab();
    const now = new Date("2026-09-03T12:00:00Z");

    const old = await makeSignature(tab.id, new Date("2026-07-01T00:00:00Z")); // 64 days old
    const recent = await makeSignature(tab.id, new Date("2026-08-20T00:00:00Z")); // 14 days old

    const service = new SignatureRetentionService({ prisma, now: () => now });
    const deletedCount = await service.purgeExpired();

    expect(deletedCount).toBe(1);
    await expect(prisma.signature.findUnique({ where: { id: old.id } })).resolves.toBeNull();
    await expect(prisma.signature.findUnique({ where: { id: recent.id } })).resolves.not.toBeNull();
  });

  it("respects a live signatureRetentionDays change (read fresh each run, not cached)", async () => {
    await prisma.venueFeatureFlags.upsert({ where: { id: "global" }, update: { signatureRetentionDays: 90 }, create: { id: "global", signatureRetentionDays: 90 } });
    const tab = await makeTab();
    const now = new Date("2026-09-03T12:00:00Z");
    const thirtyDaysOld = await makeSignature(tab.id, new Date("2026-08-04T12:00:00Z"));

    const service = new SignatureRetentionService({ prisma, now: () => now });
    expect(await service.purgeExpired()).toBe(0); // 30 days old, 90-day retention — kept

    await prisma.venueFeatureFlags.update({ where: { id: "global" }, data: { signatureRetentionDays: 10 } });
    expect(await service.purgeExpired()).toBe(1); // same service instance, retention now 10 days — purged
    await expect(prisma.signature.findUnique({ where: { id: thirtyDaysOld.id } })).resolves.toBeNull();
  });
});

describe("SignatureRetentionService.start/stop", () => {
  // Real short intervals + real waits, same reasoning as BackupService's
  // own start/stop tests — deliberately not fake timers.
  it("runs a purge sweep on the configured interval, and stop() halts further runs", async () => {
    await prisma.venueFeatureFlags.upsert({ where: { id: "global" }, update: { signatureRetentionDays: 90 }, create: { id: "global", signatureRetentionDays: 90 } });
    let runs = 0;
    const service = new SignatureRetentionService({ prisma, intervalMs: 20 });
    const originalPurge = service.purgeExpired.bind(service);
    service.purgeExpired = async () => {
      runs++;
      return originalPurge();
    };

    service.start();
    expect(runs).toBe(0); // no immediate run on start()

    await new Promise((r) => setTimeout(r, 100));
    service.stop();
    const countAtStop = runs;
    expect(countAtStop).toBeGreaterThanOrEqual(2);

    await new Promise((r) => setTimeout(r, 60));
    expect(runs).toBe(countAtStop); // no further runs after stop()
  });
});
