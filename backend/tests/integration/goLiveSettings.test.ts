// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/lib/prisma.js";
import { hashPassword } from "../../src/staff/passwordHashing.js";
import { PRIVILEGE_KEYS } from "../../src/staff/privileges.js";
import { startStaffSubsystem } from "../../src/staff/index.js";
import { getActiveProviderId, getActiveProviderConfig, getGuestPaymentMode, usePaymentSettings } from "../../src/payments/index.js";
import { listStripeReaders, getSquareSetup, createSquareDeviceCode } from "../../src/services/paymentSettingsService.js";
import { getVenueSettings, loadVenueSettings } from "../../src/services/venueSettingsService.js";
import { getPrinterService } from "../../src/printing/index.js";
import type { HttpClient } from "../../src/payments/adapters/GenericRESTAdapter.js";

const app = createApp();
const password = "go-live-settings-test-password";
let payments: string;
let adminOnly: string;
const as = (username: string) => ({ staffUsername: username, staffPassword: password });

async function staffWith(keys: string[]): Promise<string> {
  const category = await prisma.privilegeCategory.create({ data: { name: `Go-live ${randomUUID()}` } });
  for (const key of keys) {
    const privilege = await prisma.privilege.upsert({ where: { key }, update: {}, create: { key, description: "test" } });
    await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  }
  const username = `go-live-${randomUUID()}`;
  const user = await prisma.staffUser.create({ data: { username, passwordHash: await hashPassword(password) } });
  await prisma.staffUserCategory.create({ data: { staffUserId: user.id, categoryId: category.id } });
  return username;
}

/** A canned processor: records each request, answers from `routes` by "METHOD path-fragment". */
function fakeHttp(routes: Record<string, { status: number; json: unknown }>) {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const http: HttpClient = async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body as string | undefined });
    const key = Object.keys(routes).find((k) => {
      const [m, fragment] = k.split(" ");
      return m === method && url.includes(fragment);
    });
    const reply = key ? routes[key] : { status: 404, json: {} };
    return { status: reply.status, json: async () => reply.json };
  };
  return { http, calls };
}

const clearSettings = async () => {
  await prisma.paymentSettings.deleteMany();
  await prisma.venueSettings.deleteMany();
  usePaymentSettings(null);
  await loadVenueSettings();
};

beforeAll(async () => {
  await clearSettings();
  payments = await staffWith([PRIVILEGE_KEYS.MANAGE_PAYMENTS, PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS]);
  adminOnly = await staffWith([PRIVILEGE_KEYS.MANAGE_ADMIN_SETTINGS]);
});

afterAll(clearSettings);

describe("Manager Settings -> Payments", () => {
  it("starts from .env.prod, in practice mode, with no secrets", async () => {
    const res = await request(app).get("/api/admin/payment-settings").expect(200);
    expect(res.body).toMatchObject({ source: "env", provider: "MOCK", stripe: { secretKeySet: false } });
  });

  it("needs MANAGE_PAYMENTS, not just admin settings, to change where card money goes", async () => {
    await request(app).patch("/api/admin/payment-settings").send({ provider: "MOCK" }).expect(401);
    await request(app).patch("/api/admin/payment-settings").send({ provider: "MOCK", ...as(adminOnly) }).expect(403);
  });

  it("saves a Stripe key without ever sending it back, and switches checkout over once a reader is chosen", async () => {
    const key = "sk_test_51abcdefghijklmnopqrstuvwxyz1234";
    const saved = await request(app).patch("/api/admin/payment-settings").send({ stripeSecretKey: key, ...as(payments) }).expect(200);
    expect(JSON.stringify(saved.body)).not.toContain(key);
    expect(saved.body.stripe).toMatchObject({ secretKeySet: true, secretKeyHint: "…1234", mode: "test" });
    expect(getActiveProviderId()).toBe("MOCK");

    await request(app).patch("/api/admin/payment-settings").send({ provider: "STRIPE_TERMINAL", ...as(payments) }).expect(400);
    await request(app)
      .patch("/api/admin/payment-settings")
      .send({ provider: "STRIPE_TERMINAL", stripeReaderId: "tmr_123", ...as(payments) })
      .expect(200);
    expect(getActiveProviderId()).toBe("STRIPE_TERMINAL");
    expect(getActiveProviderConfig()).toEqual({ secretKey: key, readerId: "tmr_123" });
  });

  it("rejects keys that aren't Stripe's, and a test key paired with a live one", async () => {
    for (const body of [{ stripeSecretKey: "pk_live_oops" }, { stripePublishableKey: "sk_test_oops" }, { stripePublishableKey: "pk_live_abc" }]) {
      await request(app).patch("/api/admin/payment-settings").send({ ...body, ...as(payments) }).expect(400);
    }
  });

  it("turns on guest phone payments only with both Stripe keys", async () => {
    await request(app).patch("/api/admin/payment-settings").send({ guestProvider: "STRIPE", ...as(payments) }).expect(400);
    await request(app)
      .patch("/api/admin/payment-settings")
      .send({ guestProvider: "STRIPE", stripePublishableKey: "pk_test_abc", ...as(payments) })
      .expect(200);
    expect(getGuestPaymentMode()).toBe("STRIPE");
  });

  it("lists the Stripe account's readers, and explains a rejected key", async () => {
    const { http, calls } = fakeHttp({
      "GET /terminal/readers": {
        status: 200,
        json: { data: [{ id: "tmr_1", label: "Bar", device_type: "bbpos_wisepos_e", status: "online", location: "tml_1" }] },
      },
    });
    expect(await listStripeReaders(http)).toEqual([{ id: "tmr_1", label: "Bar", deviceType: "bbpos_wisepos_e", status: "online", locationId: "tml_1" }]);
    expect(calls[0].headers.Authorization).toMatch(/^Bearer sk_test_/);

    const rejected = fakeHttp({ "GET /terminal/readers": { status: 401, json: { error: { message: "Invalid API Key" } } } });
    await expect(listStripeReaders(rejected.http)).rejects.toThrow(/didn't accept the saved key/);
  });

  it("finds Square locations and paired Terminals, and makes a pairing code", async () => {
    await request(app)
      .patch("/api/admin/payment-settings")
      .send({ squareAccessToken: "EAAAsandbox-token", squareEnvironment: "sandbox", ...as(payments) })
      .expect(200);
    const { http, calls } = fakeHttp({
      "GET /locations": { status: 200, json: { locations: [{ id: "L1", name: "Taproom" }] } },
      "GET /devices/codes": { status: 200, json: { device_codes: [{ device_id: "dev_1", name: "freebeer", location_id: "L1" }, { code: "UNPAIRED" }] } },
      "POST /devices/codes": { status: 200, json: { device_code: { code: "ABCDEF", pair_by: "2026-10-14T12:05:00Z" } } },
    });
    expect(await getSquareSetup(http)).toEqual({
      locations: [{ id: "L1", name: "Taproom" }],
      devices: [{ deviceId: "dev_1", name: "freebeer", locationId: "L1" }],
    });
    expect(calls[0].url).toContain("squareupsandbox.com");
    expect(await createSquareDeviceCode("L1", http)).toEqual({ code: "ABCDEF", pairBy: "2026-10-14T12:05:00Z" });
    expect(JSON.parse(calls[2].body!).device_code).toMatchObject({ product_type: "TERMINAL_API", location_id: "L1" });
  });

  it("can go back to practice mode", async () => {
    await request(app).patch("/api/admin/payment-settings").send({ provider: "MOCK", guestProvider: "MOCK", ...as(payments) }).expect(200);
    expect(getActiveProviderId()).toBe("MOCK");
  });
});

describe("Manager Settings -> receipt printer and brewery name", () => {
  it("changes the receipt header and printer, and re-points receipts waiting to print", async () => {
    const tab = await prisma.tab.create({ data: { tabName: `Printer move ${randomUUID()}` } });
    const job = await prisma.printJob.create({
      data: { tabId: tab.id, printerIp: getVenueSettings().printerIp, payload: new Uint8Array([1]), status: "FAILED", attemptedAt: new Date() },
    });

    await request(app).patch("/api/admin/venue-settings").send({ printerIp: "192.168.7.20", ...as(adminOnly) }).expect(200);
    const res = await request(app)
      .patch("/api/admin/venue-settings")
      .send({ breweryName: "Lakeside Brewing", breweryAddress: "1 Shore Rd", ...as(adminOnly) })
      .expect(200);

    expect(res.body).toEqual({ breweryName: "Lakeside Brewing", breweryAddress: "1 Shore Rd", printerIp: "192.168.7.20" });
    expect((await prisma.printJob.findUniqueOrThrow({ where: { id: job.id } })).printerIp).toBe("192.168.7.20");
    expect((getPrinterService() as unknown as { printerIp: string }).printerIp).toBe("192.168.7.20");
    await prisma.tab.delete({ where: { id: tab.id } });
  });

  it("rejects a blank name or a printer address that isn't one", async () => {
    await request(app).patch("/api/admin/venue-settings").send({ breweryName: " ", ...as(adminOnly) }).expect(400);
    await request(app).patch("/api/admin/venue-settings").send({ printerIp: "http://printer", ...as(adminOnly) }).expect(400);
  });
});

describe("privileges added by an upgrade", () => {
  it("are granted to the Owner category, so the owner isn't locked out of new features", async () => {
    const owner = await prisma.privilegeCategory.upsert({ where: { name: "Owner" }, update: {}, create: { name: "Owner" } });
    await prisma.privilege.deleteMany({ where: { key: PRIVILEGE_KEYS.MANAGE_PAYMENTS } });
    await startStaffSubsystem();
    const granted = await prisma.privilegeCategoryPrivilege.findFirst({
      where: { categoryId: owner.id, privilege: { key: PRIVILEGE_KEYS.MANAGE_PAYMENTS } },
    });
    expect(granted).not.toBeNull();
  });
});

describe("on the public demo (DEMO_MODE=true)", () => {
  const ownerUsername = process.env.OWNER_USERNAME;
  let demoOwnerId: string;

  beforeAll(async () => {
    process.env.DEMO_MODE = "true";
    process.env.OWNER_USERNAME = `demo-owner-${randomUUID()}`;
    demoOwnerId = (await prisma.staffUser.create({ data: { username: process.env.OWNER_USERNAME, passwordHash: await hashPassword(password) } })).id;
  });

  afterAll(async () => {
    delete process.env.DEMO_MODE;
    process.env.OWNER_USERNAME = ownerUsername;
    await prisma.staffUser.delete({ where: { id: demoOwnerId } });
  });

  it("refuses to connect a card processor, even for the owner", async () => {
    const res = await request(app).patch("/api/admin/payment-settings").send({ provider: "MOCK", ...as(payments) }).expect(403);
    expect(res.body.error).toMatch(/public demo/);
    await request(app).post("/api/admin/payment-settings/stripe-readers").send(as(payments)).expect(403);
  });

  it("ignores any saved processor at startup", async () => {
    await prisma.paymentSettings.upsert({ where: { id: "global" }, create: { id: "global", provider: "SQUARE_TERMINAL" }, update: { provider: "SQUARE_TERMINAL" } });
    const { loadPaymentSettings } = await import("../../src/services/paymentSettingsService.js");
    await loadPaymentSettings();
    expect(getActiveProviderId()).toBe("MOCK");
  });

  it("won't change or deactivate the published owner login", async () => {
    const manager = await staffWith([PRIVILEGE_KEYS.MANAGE_PRIVILEGES]);
    const res = await request(app).patch(`/api/admin/staff-users/${demoOwnerId}`).send({ active: false, ...as(manager) }).expect(403);
    expect(res.body.error).toMatch(/public demo/);
    await request(app).patch(`/api/admin/staff-users/${demoOwnerId}`).send({ password: "something-new", ...as(manager) }).expect(403);
  });
});
