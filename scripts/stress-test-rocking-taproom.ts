#!/usr/bin/env tsx
// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

// v0.4.0 capstone: a realistic, narrative load test against a REAL
// RUNNING backend (real HTTP + real Socket.io, same convention as
// scripts/stress-test.ts) — 2 bartenders, 4 servers, 1 owner on-site,
// all 12 seeded taps in play, 16 full tables (6 people each, some
// filling in gradually, some arriving in two waves) plus 12 individual
// bar tabs, for 15 simulated minutes ("the place is rocking"). A subset
// of tables also gets concurrent guest QR self-order traffic, and the
// owner runs a slow drumbeat of exception-only "odd events" (voids, a
// refund, a mid-service pricing-rule toggle, a cash-drawer no-sale, and
// one deliberately-wrong-password attempt that MUST be rejected).
//
// Unlike scripts/stress-test.ts, this script also needs a handful of
// PRIVILEGED actions (table provisioning, void, refund, pricing-rule
// toggle, cash-drawer no-sale) that have no way to self-provision
// credentials over HTTP — so it connects to the database directly
// (via Prisma, reading DATABASE_URL out of backend/.env) just long
// enough to mint a throwaway fully-privileged staff account at startup,
// and deletes it again at the end. Every actual load-generating request
// still goes over real HTTP, same as scripts/stress-test.ts.
//
// IMPORTANT: run this against a backend with PAYMENT_PROVIDER=MOCK.
// backend/.env in this repo is sometimes left pointed at a real
// Stripe/Square *sandbox* adapter for manual payment testing — this
// script does dozens of real preauth/checkout/split-checkout/cash-
// checkout calls, which would otherwise hammer that sandbox repeatedly
// for no reason. `PAYMENT_PROVIDER=MOCK npm run dev --workspace backend`
// (or equivalent) before running this.
//
// Usage:
//   npm run stress-test:rocking-taproom
//   npm run stress-test:rocking-taproom -- --host=http://localhost:4000 --duration=900000
//
// Exit code 0 = pass, 1 = fail. See "Verification bar" in the doc
// comments below main() for exactly what has to hold.

import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { io, type Socket } from "socket.io-client";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// --- CLI args ----------------------------------------------------------------

const args = process.argv.slice(2);
function flag(name: string, fallback: string): string {
  const match = args.find((a) => a.startsWith(`--${name}=`));
  return match ? match.split("=").slice(1).join("=") : fallback;
}

const HOST = flag("host", process.env.STRESS_TEST_HOST ?? "http://localhost:4000");
const DURATION_MS = Number(flag("duration", "900000")); // 15 minutes
const TABLE_BASE = 700000 + Math.floor(Math.random() * 90000);

// Tunable "realism" constants — see plan doc for the reasoning behind
// each; none of these are hard industry figures, just plausible
// defaults easy to adjust in one place.
const AVG_ROUND_GAP_MS = 90_000; // ~90s average time to pour/serve a round
const ROUND_GAP_JITTER = 0.4;
const SPLIT_CHECK_PCT = 0.25;
const TABLE_CASH_PCT = 0.15;
const BAR_CASH_PCT = 0.25;
const COMING_TOGETHER_COUNT = 5; // of 16 tables
const GUEST_QR_TABLE_COUNT = 4; // of 16 tables, one per server

const TABLE_COUNT = 16;
const SERVER_COUNT = 4;
const BARTENDER_COUNT = 2;
const BAR_TABS_PER_BARTENDER = 6; // 12 individual tabs total

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}
function jitter(base: number, pct: number): number {
  return base * (1 - pct + Math.random() * pct * 2);
}
function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}
function pickN<T>(arr: T[], n: number): T[] {
  return Array.from({ length: n }, () => pickRandom(arr));
}

// --- tiny HTTP client (same shape as scripts/stress-test.ts) -----------------

interface ApiResult<T> {
  ok: boolean;
  status: number;
  body: T | { error?: string; tab?: { id: string } };
}

async function api<T = unknown>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const res = await fetch(`${HOST}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers as Record<string, string> | undefined) },
  });
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

// --- metrics -------------------------------------------------------------------

interface UnexpectedFailure {
  where: string;
  status: number;
  detail: string;
}

type TabState = "open" | "paid" | "voided" | "left-open-intentionally";
interface TrackedTab {
  label: string;
  kind: "table" | "bar" | "owner";
  state: TabState;
}

const metrics = {
  requestsSent: 0,
  unexpectedFailures: [] as UnexpectedFailure[],
  expectedRejections: 0,
  tablesOpened: 0,
  barTabsOpened: 0,
  orderItemsAdded: 0,
  guestOrderRequestsSubmitted: 0,
  guestOrderRequestsFulfilled: 0,
  checkouts: 0,
  splitCheckouts: 0,
  cashCheckouts: 0,
  ownerActions: 0,
  securityCheckPassed: false,
};

const deductedByTap = new Map<string, number>();
function recordDeduction(tapId: string | null | undefined, volumeOz: number | null | undefined): void {
  if (!tapId || !volumeOz) return;
  deductedByTap.set(tapId, (deductedByTap.get(tapId) ?? 0) + volumeOz);
}
function reverseDeduction(tapId: string | null | undefined, volumeOz: number | null | undefined): void {
  if (!tapId || !volumeOz) return;
  deductedByTap.set(tapId, (deductedByTap.get(tapId) ?? 0) - volumeOz);
}
function recordUnexpected(where: string, status: number, detail: string): void {
  metrics.unexpectedFailures.push({ where, status, detail });
}

const tabRegistry = new Map<string, TrackedTab>();
function trackTab(id: string, label: string, kind: TrackedTab["kind"]): void {
  tabRegistry.set(id, { label, kind, state: "open" });
}
function markTab(id: string, state: TabState): void {
  const t = tabRegistry.get(id);
  if (t) t.state = state;
}

// --- self-bootstrapped privileged staff account -------------------------------
// The only place this script touches the database directly rather than
// HTTP — see the top-of-file doc comment for why.

function loadBackendDatabaseUrl(): string {
  const envPath = path.join(__dirname, "..", "backend", ".env");
  const text = readFileSync(envPath, "utf-8");
  const match = text.match(/^DATABASE_URL=(.+)$/m);
  if (!match) throw new Error(`No DATABASE_URL found in ${envPath}`);
  return match[1].trim().replace(/^"|"$/g, "");
}
// This file runs as CJS under tsx (no "type":"module" at the repo
// root), so these have to be dynamic imports loaded once at the top of
// main() rather than top-level awaits — top-level await isn't legal in
// CJS output.
let prisma: InstanceType<typeof import("../backend/node_modules/@prisma/client/index.js").PrismaClient>;
let hashPassword: typeof import("../backend/src/staff/passwordHashing.js").hashPassword;
let PRIVILEGE_KEYS: typeof import("../backend/src/staff/privileges.js").PRIVILEGE_KEYS;
let PRIVILEGE_DESCRIPTIONS: typeof import("../backend/src/staff/privileges.js").PRIVILEGE_DESCRIPTIONS;

async function loadPrivilegedModules(): Promise<void> {
  process.env.DATABASE_URL = loadBackendDatabaseUrl();
  const { PrismaClient } = await import("../backend/node_modules/@prisma/client/index.js");
  ({ hashPassword } = await import("../backend/src/staff/passwordHashing.js"));
  ({ PRIVILEGE_KEYS, PRIVILEGE_DESCRIPTIONS } = await import("../backend/src/staff/privileges.js"));
  prisma = new PrismaClient();
}

const STRESS_CATEGORY_NAME = "Stress Test — Rocking Taproom (temporary)";

interface StaffCreds {
  staffUsername: string;
  staffPassword: string;
}

async function bootstrapStaffAccount(): Promise<StaffCreds & { staffUserId: string; categoryId: string }> {
  for (const key of Object.values(PRIVILEGE_KEYS)) {
    await prisma.privilege.upsert({
      where: { key },
      update: {},
      create: { key, description: (PRIVILEGE_DESCRIPTIONS as Record<string, string>)[key] ?? key },
    });
  }

  const stale = await prisma.privilegeCategory.findUnique({ where: { name: STRESS_CATEGORY_NAME } });
  if (stale) {
    await prisma.staffUserCategory.deleteMany({ where: { categoryId: stale.id } });
    const staleStaff = await prisma.staffUser.findMany({ where: { categories: { some: { categoryId: stale.id } } } });
    for (const s of staleStaff) await prisma.staffUser.delete({ where: { id: s.id } }).catch(() => {});
    await prisma.privilegeCategoryPrivilege.deleteMany({ where: { categoryId: stale.id } });
    await prisma.privilegeCategory.delete({ where: { id: stale.id } });
  }

  const allPrivileges = await prisma.privilege.findMany();
  const category = await prisma.privilegeCategory.create({ data: { name: STRESS_CATEGORY_NAME } });
  for (const privilege of allPrivileges) {
    await prisma.privilegeCategoryPrivilege.create({ data: { categoryId: category.id, privilegeId: privilege.id } });
  }

  const staffUsername = `stress-owner-${randomBytes(4).toString("hex")}`;
  const staffPassword = randomBytes(16).toString("hex");
  const passwordHash = await hashPassword(staffPassword);
  const staffUser = await prisma.staffUser.create({ data: { username: staffUsername, passwordHash } });
  await prisma.staffUserCategory.create({ data: { staffUserId: staffUser.id, categoryId: category.id } });

  return { staffUsername, staffPassword, staffUserId: staffUser.id, categoryId: category.id };
}

async function teardownStaffAccount(ids: { staffUserId: string; categoryId: string }): Promise<void> {
  await prisma.staffUserCategory.deleteMany({ where: { staffUserId: ids.staffUserId } });
  await prisma.staffUser.delete({ where: { id: ids.staffUserId } }).catch(() => {});
  await prisma.privilegeCategoryPrivilege.deleteMany({ where: { categoryId: ids.categoryId } });
  await prisma.privilegeCategory.delete({ where: { id: ids.categoryId } }).catch(() => {});
  await prisma.$disconnect();
}

// --- menu ------------------------------------------------------------------------

interface PourableVariant {
  id: string;
  volumeOz: number;
  tapId: string;
}

async function loadPourableVariants(): Promise<PourableVariant[]> {
  const res = await api<any[]>("/api/items?category=DRAFT");
  if (!res.ok) throw new Error(`GET /api/items?category=DRAFT failed with ${res.status}`);
  const variants: PourableVariant[] = [];
  for (const item of res.body as any[]) {
    for (const v of item.variants ?? []) {
      if (v.associatedTapId && v.volumeOz > 0) variants.push({ id: v.id, volumeOz: v.volumeOz, tapId: v.associatedTapId });
    }
  }
  return variants;
}

async function loadMerchVariantIds(): Promise<string[]> {
  const res = await api<any[]>("/api/items?category=MERCH");
  if (!res.ok) return [];
  const ids: string[] = [];
  for (const item of res.body as any[]) for (const v of item.variants ?? []) ids.push(v.id);
  return ids;
}

// --- shared helpers: opening a table tab, adding items, draining requests ----

async function openStaffTableTab(tableNumber: number, tabName: string): Promise<string | null> {
  metrics.requestsSent++;
  const res = await api<{ id: string }>("/api/tabs", { method: "POST", body: JSON.stringify({ tabName, tableNumber }) });
  if (res.status === 409) {
    metrics.expectedRejections++; // guest phone opened this table's tab first — real, expected contention
    return (res.body as any).tab?.id ?? null;
  }
  if (!res.ok) {
    recordUnexpected(`open table tab (table ${tableNumber})`, res.status, JSON.stringify(res.body));
    return null;
  }
  return (res.body as any).id;
}

async function openGuestTableTab(qrToken: string, tabName: string): Promise<string | null> {
  metrics.requestsSent++;
  const res = await api<{ tab: { id: string } }>(`/api/guest/tables/${qrToken}/tab`, {
    method: "POST",
    body: JSON.stringify({ tabName }),
  });
  if (res.status === 409) {
    metrics.expectedRejections++; // the server opened this table's tab first
    return (res.body as any).tab?.id ?? null;
  }
  if (!res.ok) {
    recordUnexpected(`open guest table tab (qr ${qrToken.slice(0, 6)}...)`, res.status, JSON.stringify(res.body));
    return null;
  }
  return (res.body as any).tab.id;
}

/** Direct staff add — used by servers and bartenders. Returns the added order items (for deduction bookkeeping). */
async function addOrderItems(tabId: string, variantIds: string[], where: string): Promise<any[]> {
  metrics.requestsSent++;
  const res = await api<any[]>(`/api/tabs/${tabId}/order-items`, { method: "POST", body: JSON.stringify({ variantIds }) });
  if (res.status === 409) {
    metrics.expectedRejections++; // insufficient tap volume under real contention
    return [];
  }
  if (!res.ok) {
    recordUnexpected(where, res.status, JSON.stringify(res.body));
    return [];
  }
  metrics.orderItemsAdded += variantIds.length;
  for (const oi of res.body as any[]) recordDeduction(oi.variant?.associatedTapId ?? null, oi.volumeOzDeducted);
  return res.body as any[];
}

/** Every server/bartender persona periodically checks the shared pending guest-request queue between their own work — the real "whoever's free grabs the next ticket" behavior. */
async function drainSomeGuestRequests(where: string, max = 2): Promise<void> {
  metrics.requestsSent++;
  const pendingRes = await api<any[]>("/api/order-requests");
  if (!pendingRes.ok) {
    recordUnexpected(`${where} list pending`, pendingRes.status, JSON.stringify(pendingRes.body));
    return;
  }
  const pending = (pendingRes.body as any[]).slice(0, max);
  for (const request of pending) {
    metrics.requestsSent++;
    const res = await api<any>(`/api/order-requests/${request.id}/fulfill`, { method: "PATCH" });
    if (res.status === 409) {
      metrics.expectedRejections++; // another worker already resolved it, or the keg ran out
      continue;
    }
    if (!res.ok) {
      recordUnexpected(`${where} fulfill`, res.status, JSON.stringify(res.body));
      continue;
    }
    metrics.guestOrderRequestsFulfilled++;
    const fulfilled = res.body as any;
    recordDeduction(fulfilled.variant?.associatedTapId ?? null, fulfilled.variant?.volumeOz ?? null);
  }
}

async function finalDrain(): Promise<void> {
  for (let attempt = 0; attempt < 15; attempt++) {
    const pendingRes = await api<any[]>("/api/order-requests");
    if (!pendingRes.ok || (pendingRes.body as any[]).length === 0) return;
    await drainSomeGuestRequests("final drain", (pendingRes.body as any[]).length);
  }
}

/** A table/bar tab's checkout — split / cash / card, per the tunable percentages. */
async function checkout(tabId: string, label: string, splitPct: number, cashPct: number): Promise<void> {
  metrics.requestsSent++;
  const tabRes = await api<any>(`/api/tabs/${tabId}`);
  if (!tabRes.ok) {
    recordUnexpected(`${label} fetch before checkout`, tabRes.status, JSON.stringify(tabRes.body));
    return;
  }
  const orderItems = (tabRes.body as any).orderItems as { price: string }[];
  if (orderItems.length === 0) {
    // Every round happened to hit an already-depleted keg (real,
    // plausible contention under this much load) — a real bartender
    // wouldn't try to charge a tab with nothing on it; it just stays
    // open. Attempting checkout anyway would get a correct 409 back
    // (NothingToChargeError), which isn't a bug, just a pointless call.
    return;
  }
  const amount = Math.max(orderItems.reduce((sum, oi) => sum + Number(oi.price), 0), 1);

  const roll = Math.random();
  if (roll < splitPct) {
    metrics.requestsSent++;
    const res = await api(`/api/tabs/${tabId}/split-checkout`, {
      method: "POST",
      headers: { "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ amount, shareCount: 2 + Math.floor(Math.random() * 4) }),
    });
    if (res.ok) {
      metrics.splitCheckouts++;
      metrics.checkouts++;
      markTab(tabId, "paid");
    } else recordUnexpected(`${label} split-checkout`, res.status, JSON.stringify(res.body));
    return;
  }

  if (roll < splitPct + cashPct) {
    // amountDue on the server is subtotal + tax + tip (cashCheckoutTab) —
    // `amount` here is only the pre-tax subtotal, so tendering just
    // amount+$5 was routinely short once tax and this tip stacked on
    // top of it (a real bug in this script, not the app — found via the
    // very first smoke-test run). *1.15 comfortably covers any
    // realistic tax rate; the customer handing over more than the exact
    // total (producing change) is realistic bar behavior anyway.
    metrics.requestsSent++;
    const tip = Math.round(amount * 0.15 * 100) / 100;
    const res = await api(`/api/tabs/${tabId}/cash-checkout`, {
      method: "POST",
      headers: { "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ amountTendered: Math.ceil(amount * 1.15 + tip + 5), tip }),
    });
    if (res.ok) {
      metrics.cashCheckouts++;
      metrics.checkouts++;
      markTab(tabId, "paid");
    } else recordUnexpected(`${label} cash-checkout`, res.status, JSON.stringify(res.body));
    return;
  }

  metrics.requestsSent++;
  const preauthRes = await api(`/api/tabs/${tabId}/preauth`, {
    method: "POST",
    headers: { "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ amount }),
  });
  if (!preauthRes.ok) {
    recordUnexpected(`${label} preauth`, preauthRes.status, JSON.stringify(preauthRes.body));
    return;
  }
  metrics.requestsSent++;
  const checkoutRes = await api(`/api/tabs/${tabId}/checkout`, {
    method: "POST",
    headers: { "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ tip: Math.round(amount * 0.18 * 100) / 100 }),
  });
  if (checkoutRes.ok) {
    metrics.checkouts++;
    markTab(tabId, "paid");
  } else recordUnexpected(`${label} checkout`, checkoutRes.status, JSON.stringify(checkoutRes.body));
}

// --- table worker (a server's table, 1 of 16) -----------------------------------

interface TableSpec {
  index: number;
  serverIndex: number;
  tableNumber: number;
  comingTogether: boolean;
  guestQr: { qrToken: string } | null;
}

async function runTableWorker(spec: TableSpec, pourable: PourableVariant[], runStart: number, runEnd: number): Promise<void> {
  const label = `server[${spec.serverIndex}] table ${spec.tableNumber}`;
  const openAtMs = Math.random() * Math.min(300_000, runEnd - runStart - 120_000);
  await sleep(runStart + openAtMs - Date.now());

  // If this table is guest-QR-enabled, race the guest phone's own open
  // attempt (launched separately in main()) — whichever gets there
  // first wins, the other joins the same tab via the 409 body. A small
  // random stagger between the two attempts, not a dead heat every time.
  await sleep(Math.random() * 3000);
  const tabId = await openStaffTableTab(spec.tableNumber, `Table ${spec.tableNumber}`);
  if (!tabId) return;
  metrics.tablesOpened++;
  trackTab(tabId, label, "table");

  const checkoutAtMs = jitter(runEnd - runStart - 60_000, 0.1);
  const windowMs = Math.max(30_000, checkoutAtMs - openAtMs - 20_000);

  if (spec.comingTogether) {
    // Small first wave shortly after opening...
    await sleep(runStart + openAtMs + 15_000 - Date.now());
    const items = pickN(pourable, 1 + Math.floor(Math.random() * 2)).map((v) => v.id);
    await addOrderItems(tabId, items, `${label} round 1 (first wave)`);

    // ...then the rest of the party joins later, same still-open tab.
    const secondWaveAt = runStart + openAtMs + Math.min(windowMs * 0.6, 4 * 60_000);
    await sleep(secondWaveAt - Date.now());
    const bigItems = pickN(pourable, 5 + Math.floor(Math.random() * 3)).map((v) => v.id);
    await addOrderItems(tabId, bigItems, `${label} round 2 (rest of party arrives)`);
  } else {
    const numRounds = 3 + Math.floor(Math.random() * 2);
    for (let round = 0; round < numRounds; round++) {
      const gap = jitter(Math.min(AVG_ROUND_GAP_MS, windowMs / numRounds), ROUND_GAP_JITTER);
      await sleep(gap);
      const items = pickN(pourable, 1 + Math.floor(Math.random() * 3)).map((v) => v.id);
      await addOrderItems(tabId, items, `${label} round ${round + 1}`);
      if (Math.random() < 0.2) await drainSomeGuestRequests(label);
    }
  }

  const remaining = runStart + checkoutAtMs - Date.now();
  if (remaining > 0) await sleep(remaining);
  await checkout(tabId, label, SPLIT_CHECK_PCT, TABLE_CASH_PCT);
}

// --- guest phone worker (self-order on the guest-QR-enabled tables) -----------

async function runGuestPhoneWorker(spec: TableSpec, pourable: PourableVariant[], runStart: number, runEnd: number): Promise<void> {
  if (!spec.guestQr) return;
  const socket: Socket = io(HOST, { transports: ["websocket"], forceNew: true });
  await new Promise<void>((resolve) => {
    socket.on("connect", () => resolve());
    socket.on("connect_error", () => resolve());
  });

  // Clamped to the actual run length (same reasoning as runTableWorker's
  // openAtMs) — an unclamped 5-minute cap here would leave this worker
  // asleep well past the end of a short smoke-test run, hanging
  // main()'s Promise.allSettled on a schedule built for a 15-minute run.
  const openAtMs = Math.random() * Math.max(1000, Math.min(300_000, runEnd - runStart - 30_000));
  await sleep(runStart + openAtMs + Math.random() * 3000 - Date.now());

  const tabId = await openGuestTableTab(spec.guestQr.qrToken, `Table ${spec.tableNumber} guest`);
  if (!tabId) {
    socket.disconnect();
    return;
  }
  if (!tabRegistry.has(tabId)) trackTab(tabId, `guest phone @ table ${spec.tableNumber}`, "table");

  for (let round = 0; round < 2; round++) {
    await sleep(jitter(AVG_ROUND_GAP_MS * 1.5, 0.4));
    const variant = pickRandom(pourable);
    metrics.requestsSent++;
    const res = await api(`/api/guest/tabs/${tabId}/order-requests`, {
      method: "POST",
      body: JSON.stringify({ variantIds: [variant.id], clientRequestId: randomUUID() }),
    });
    if (res.status === 403) {
      metrics.expectedRejections++; // at-table ordering could legitimately be off — not exercised here, but a safe branch
    } else if (res.status === 409) {
      metrics.expectedRejections++; // the table's server already checked the tab out from under this round — real contention
    } else if (!res.ok) {
      recordUnexpected(`guest phone @ table ${spec.tableNumber} order-request`, res.status, JSON.stringify(res.body));
    } else {
      metrics.guestOrderRequestsSubmitted++;
    }
  }

  socket.disconnect();
}

// --- bar tab worker (a bartender's individual walk-up tab, 1 of 12) ------------

async function runBarTabWorker(bartenderIndex: number, seatIndex: number, pourable: PourableVariant[], merchIds: string[], runStart: number, runEnd: number): Promise<void> {
  const label = `bartender[${bartenderIndex}] seat ${seatIndex}`;
  const openAtMs = Math.random() * Math.max(1000, runEnd - runStart - 180_000);
  await sleep(runStart + openAtMs - Date.now());

  metrics.requestsSent++;
  const createRes = await api<{ id: string }>("/api/tabs", { method: "POST", body: JSON.stringify({ tabName: `Bar Seat ${bartenderIndex}-${seatIndex}` }) });
  if (!createRes.ok) {
    recordUnexpected(`${label} create tab`, createRes.status, JSON.stringify(createRes.body));
    return;
  }
  metrics.barTabsOpened++;
  const barTabId = (createRes.body as any).id;
  trackTab(barTabId, label, "bar");

  const numRounds = 1 + Math.floor(Math.random() * 2);
  let itemsAdded = 0;
  for (let round = 0; round < numRounds; round++) {
    await sleep(jitter(AVG_ROUND_GAP_MS * 0.7, 0.4));
    const items = pickN(pourable, 1 + Math.floor(Math.random() * 2)).map((v) => v.id);
    if (Math.random() < 0.2 && merchIds.length > 0) items.push(pickRandom(merchIds));
    itemsAdded += (await addOrderItems(barTabId, items, `${label} round ${round + 1}`)).length;
  }
  if (Math.random() < 0.3) await drainSomeGuestRequests(label);

  // A real bartender wouldn't try to charge/close a tab that never
  // actually got anything poured onto it (every round happened to hit
  // an already-depleted keg, entirely plausible under this much
  // contention) — it just stays open, harmlessly, same as any other
  // legitimately-still-open tab when the run ends. Attempting checkout
  // anyway would just get a correct 409 "nothing to charge for" back.
  if (itemsAdded === 0) return;

  await sleep(jitter(30_000, 0.5));
  await checkout(barTabId, label, 0, BAR_CASH_PCT);
}

// --- dedicated queue-drain pollers (staff checking the board between real work) -

async function runQueuePoller(label: string, runEnd: number): Promise<void> {
  while (Date.now() < runEnd) {
    await drainSomeGuestRequests(label, 2);
    await sleep(5000 + Math.random() * 4000);
  }
}

// --- owner worker: exception-only "odd events" ----------------------------------

async function runOwnerWorker(creds: StaffCreds, tapIds: string[], runStart: number, runEnd: number): Promise<string | null> {
  // The odd-events schedule below is written as absolute offsets tuned
  // for the full 15-minute (900,000ms) scenario — `at(ms)` scales each
  // one proportionally to whatever DURATION_MS actually is, so a short
  // smoke-test run (--duration=60000) still spaces the owner's actions
  // out sensibly instead of the last few blowing straight past the end
  // of the run (and leaving main()'s Promise.allSettled waiting on a
  // schedule built for a run 15x longer than the one that's happening).
  const REFERENCE_DURATION_MS = 900_000;
  const runLengthMs = runEnd - runStart;
  const at = (referenceMs: number) => sleep(runStart + (referenceMs / REFERENCE_DURATION_MS) * runLengthMs - Date.now());

  // Cash-drawer session — routine, ungated (needed before any cash-checkout
  // can succeed anywhere in the run). It's a real venue-wide singleton
  // (only one open session at a time), so a 409 here doesn't necessarily
  // mean anything went wrong — a previous run's session (or a genuine
  // real till someone forgot to close) can legitimately still be open;
  // join it rather than treating that as a failure.
  metrics.requestsSent++;
  let sessionId: string | null = null;
  const sessionRes = await api<{ id: string }>("/api/cash-drawer/sessions", {
    method: "POST",
    body: JSON.stringify({ startingFloat: 200, staffName: "Owner (stress test)" }),
  });
  if (sessionRes.ok) {
    sessionId = (sessionRes.body as any).id;
  } else if (sessionRes.status === 409) {
    metrics.expectedRejections++;
    metrics.requestsSent++;
    const currentRes = await api<{ id: string } | null>("/api/cash-drawer/sessions/current");
    sessionId = currentRes.ok && currentRes.body ? (currentRes.body as any).id : null;
    if (!sessionId) recordUnexpected("owner fetch current cash-drawer session", currentRes.status, JSON.stringify(currentRes.body));
  } else {
    recordUnexpected("owner open cash-drawer session", sessionRes.status, JSON.stringify(sessionRes.body));
  }

  // A MANUAL "kick the keg" pricing rule on one tap.
  metrics.requestsSent++;
  const ruleRes = await api<{ id: string }>("/api/admin/pricing-rules", {
    method: "POST",
    body: JSON.stringify({
      name: "Stress Test: Kick the Keg",
      scopeType: "TAP",
      tapId: pickRandom(tapIds),
      scheduleType: "MANUAL",
      discountType: "PERCENT_OFF",
      discountValue: 20,
      ...creds,
    }),
  });
  const ruleId = ruleRes.ok ? (ruleRes.body as any).id : null;
  if (!ruleRes.ok) recordUnexpected("owner create pricing rule", ruleRes.status, JSON.stringify(ruleRes.body));
  metrics.ownerActions++;

  // Two "mistake tabs" only the owner ever touches.
  await at(5_000);
  const mistake1 = await api<{ id: string }>("/api/tabs", { method: "POST", body: JSON.stringify({ tabName: "Owner Correction 1" }) });
  const mistake2 = await api<{ id: string }>("/api/tabs", { method: "POST", body: JSON.stringify({ tabName: "Owner Correction 2" }) });
  const mistake1Id = mistake1.ok ? (mistake1.body as any).id : null;
  const mistake2Id = mistake2.ok ? (mistake2.body as any).id : null;
  if (mistake1Id) trackTab(mistake1Id, "owner mistake tab 1", "owner");
  if (mistake2Id) trackTab(mistake2Id, "owner mistake tab 2", "owner");

  let mistake1Deductions: { tapId: string | null; volumeOz: number | null }[] = [];
  const pourableForOwner = await loadPourableVariants();
  if (mistake1Id) {
    const items = pickN(pourableForOwner, 2).map((v) => v.id);
    const added = await addOrderItems(mistake1Id, items, "owner mistake tab 1");
    mistake1Deductions = added.map((oi: any) => ({ tapId: oi.variant?.associatedTapId ?? null, volumeOz: oi.volumeOzDeducted }));
  }
  if (mistake2Id) {
    const items = pickN(pourableForOwner, 2).map((v) => v.id);
    await addOrderItems(mistake2Id, items, "owner mistake tab 2");
  }
  metrics.ownerActions++;

  // Activate kick-the-keg.
  await at(60_000);
  if (ruleId) {
    metrics.requestsSent++;
    const res = await api(`/api/admin/pricing-rules/${ruleId}/activate`, { method: "POST", body: JSON.stringify({ ...creds }) });
    if (!res.ok) recordUnexpected("owner activate pricing rule", res.status, JSON.stringify(res.body));
    metrics.ownerActions++;
  }

  // Deliberate wrong-password privileged attempt — MUST be rejected.
  await at(180_000);
  if (mistake1Id) {
    metrics.requestsSent++;
    const res = await api(`/api/tabs/${mistake1Id}/close`, {
      method: "PATCH",
      body: JSON.stringify({ restoreVolume: true, staffUsername: creds.staffUsername, staffPassword: "definitely-the-wrong-password" }),
    });
    metrics.securityCheckPassed = res.status === 401;
    if (res.status !== 401) {
      recordUnexpected("owner void with WRONG password (must be rejected)", res.status, JSON.stringify(res.body));
    } else {
      metrics.expectedRejections++;
    }
    metrics.ownerActions++;
  }

  // The real void, with the real password.
  await at(200_000);
  if (mistake1Id) {
    metrics.requestsSent++;
    const res = await api(`/api/tabs/${mistake1Id}/close`, {
      method: "PATCH",
      body: JSON.stringify({ restoreVolume: true, ...creds }),
    });
    if (res.ok) {
      markTab(mistake1Id, "voided");
      for (const d of mistake1Deductions) reverseDeduction(d.tapId, d.volumeOz);
    } else {
      recordUnexpected("owner void mistake tab 1", res.status, JSON.stringify(res.body));
    }
    metrics.ownerActions++;
  }

  // Deactivate kick-the-keg.
  await at(300_000);
  if (ruleId) {
    metrics.requestsSent++;
    const res = await api(`/api/admin/pricing-rules/${ruleId}/deactivate`, { method: "POST", body: JSON.stringify({ ...creds }) });
    if (!res.ok) recordUnexpected("owner deactivate pricing rule", res.status, JSON.stringify(res.body));
    metrics.ownerActions++;
  }

  // First no-sale.
  await at(420_000);
  if (sessionId) {
    metrics.requestsSent++;
    const res = await api(`/api/cash-drawer/sessions/${sessionId}/no-sale`, { method: "POST", body: JSON.stringify({ note: "Till check", ...creds }) });
    if (!res.ok) recordUnexpected("owner no-sale #1", res.status, JSON.stringify(res.body));
    metrics.ownerActions++;
  }

  // Check out mistake tab 2, then refund a few dollars off it.
  await at(500_000);
  if (mistake2Id) {
    await checkout(mistake2Id, "owner mistake tab 2", 0, 0);
    const tabRes = await api<any>(`/api/tabs/${mistake2Id}`);
    const txn = tabRes.ok ? ((tabRes.body as any).paymentTransactions ?? [])[0] : null;
    if (txn) {
      metrics.requestsSent++;
      const res = await api(`/api/tabs/${mistake2Id}/transactions/${txn.id}/refund`, {
        method: "POST",
        headers: { "Idempotency-Key": randomUUID() },
        body: JSON.stringify({ amount: 2, reason: "Guest complaint (stress test)", ...creds }),
      });
      if (!res.ok) recordUnexpected("owner refund", res.status, JSON.stringify(res.body));
      metrics.ownerActions++;
    }
  }

  // Reactivate kick-the-keg for the back half of the run.
  await at(600_000);
  if (ruleId) {
    metrics.requestsSent++;
    const res = await api(`/api/admin/pricing-rules/${ruleId}/activate`, { method: "POST", body: JSON.stringify({ ...creds }) });
    if (!res.ok) recordUnexpected("owner re-activate pricing rule", res.status, JSON.stringify(res.body));
    metrics.ownerActions++;
  }

  // Second no-sale.
  await at(750_000);
  if (sessionId) {
    metrics.requestsSent++;
    const res = await api(`/api/cash-drawer/sessions/${sessionId}/no-sale`, { method: "POST", body: JSON.stringify({ note: "Till check 2", ...creds }) });
    if (!res.ok) recordUnexpected("owner no-sale #2", res.status, JSON.stringify(res.body));
    metrics.ownerActions++;
  }

  // Leave the pricing rule off before the run ends — but deliberately
  // NOT closing the cash-drawer session here: this worker runs
  // concurrently with every table/bar worker in the same Promise.
  // allSettled in main(), and a straggler's cash-checkout landing after
  // the session closes would be a real (if harmless) failure — a lost
  // sale, not just a metrics blip. The session gets closed in main(),
  // strictly after every other worker has actually finished.
  await at(Math.max(runEnd - runStart - 20_000, 0));
  if (ruleId) {
    metrics.requestsSent++;
    await api(`/api/admin/pricing-rules/${ruleId}/deactivate`, { method: "POST", body: JSON.stringify({ ...creds }) });
  }

  return sessionId;
}

// --- main --------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("freebeer rocking-taproom stress test");
  console.log(`  host: ${HOST}`);
  console.log(`  duration: ${DURATION_MS}ms (${(DURATION_MS / 60_000).toFixed(1)} min)`);
  console.log(`  2 bartenders x 6 bar tabs, 4 servers x 4 tables (16 total), 1 owner`);
  console.log("");

  await loadPrivilegedModules();

  console.log("Bootstrapping a temporary privileged staff account...");
  const creds = await bootstrapStaffAccount();

  try {
    const pourable = await loadPourableVariants();
    const merchIds = await loadMerchVariantIds();
    if (pourable.length === 0) {
      console.error("No pourable DRAFT variants found. Run `npm run db:seed` first.");
      process.exit(1);
    }
    const tapIds = [...new Set(pourable.map((v) => v.tapId))];

    const tapsRes = await api<any[]>("/api/taps");
    if (!tapsRes.ok) {
      console.error(`GET /api/taps failed with ${tapsRes.status}`);
      process.exit(1);
    }
    const baseline = new Map<string, number>();
    for (const tap of tapsRes.body as any[]) if (tapIds.includes(tap.id)) baseline.set(tap.id, tap.remainingOz);

    // Provision real Table rows (with real QR tokens) for the guest-QR subset.
    const tableNumbers = Array.from({ length: TABLE_COUNT }, (_, i) => TABLE_BASE + i);
    const comingTogetherIndices = new Set(
      Array.from({ length: TABLE_COUNT }, (_, i) => i)
        .sort(() => Math.random() - 0.5)
        .slice(0, COMING_TOGETHER_COUNT)
    );

    const tableSpecs: TableSpec[] = [];
    for (let i = 0; i < TABLE_COUNT; i++) {
      const serverIndex = i % SERVER_COUNT;
      const isGuestQr = i % (TABLE_COUNT / GUEST_QR_TABLE_COUNT) === 0;
      let guestQr: { qrToken: string } | null = null;
      if (isGuestQr) {
        console.log(`Provisioning guest QR table ${tableNumbers[i]}...`);
        const res = await api<{ qrToken: string }>("/api/admin/tables", {
          method: "POST",
          body: JSON.stringify({ tableNumber: tableNumbers[i], ...creds }),
        });
        if (res.ok) guestQr = { qrToken: (res.body as any).qrToken };
        else recordUnexpected(`provision table ${tableNumbers[i]}`, res.status, JSON.stringify(res.body));
      }
      tableSpecs.push({ index: i, serverIndex, tableNumber: tableNumbers[i], comingTogether: comingTogetherIndices.has(i), guestQr });
    }

    console.log(`Loaded ${pourable.length} pourable variants across ${baseline.size} taps, ${merchIds.length} merch variants.`);
    console.log("Starting 15 minutes of load...\n");

    const runStart = Date.now();
    const runEnd = runStart + DURATION_MS;

    const workers: Promise<unknown>[] = [];
    for (const spec of tableSpecs) {
      workers.push(runTableWorker(spec, pourable, runStart, runEnd));
      if (spec.guestQr) workers.push(runGuestPhoneWorker(spec, pourable, runStart, runEnd));
    }
    for (let b = 0; b < BARTENDER_COUNT; b++) {
      for (let s = 0; s < BAR_TABS_PER_BARTENDER; s++) {
        workers.push(runBarTabWorker(b, s, pourable, merchIds, runStart, runEnd));
      }
    }
    for (let s = 0; s < SERVER_COUNT; s++) workers.push(runQueuePoller(`server[${s}] poller`, runEnd));
    for (let b = 0; b < BARTENDER_COUNT; b++) workers.push(runQueuePoller(`bartender[${b}] poller`, runEnd));
    const ownerPromise = runOwnerWorker(creds, tapIds, runStart, runEnd);
    workers.push(ownerPromise);

    const results = await Promise.allSettled(workers);
    for (const r of results) {
      if (r.status === "rejected") recordUnexpected("worker", 0, r.reason instanceof Error ? r.reason.message : String(r.reason));
    }

    // Only now, after every table/bar/guest worker has actually
    // finished (not just the owner's own tidy-up step), close the
    // cash-drawer session — see runOwnerWorker's doc comment on why
    // this can't safely happen inside its own concurrent schedule.
    const sessionId = await ownerPromise.catch(() => null);
    if (sessionId) {
      const res = await api(`/api/cash-drawer/sessions/${sessionId}/close`, {
        method: "PATCH",
        body: JSON.stringify({ countedAmount: 200, staffName: "Owner (stress test)" }),
      });
      if (!res.ok) recordUnexpected("owner close cash-drawer session", res.status, JSON.stringify(res.body));
    }

    console.log("\nLoad finished, draining any remaining pending guest order-requests...");
    await finalDrain();

    const elapsedMs = Date.now() - runStart;

    // --- inventory drift ---------------------------------------------------
    const finalTapsRes = await api<any[]>("/api/taps");
    const finalTaps = new Map<string, number>((finalTapsRes.body as any[]).map((t) => [t.id, t.remainingOz]));
    let driftCount = 0;
    console.log("\nTap inventory reconciliation:");
    for (const [tapId, before] of baseline) {
      const deducted = deductedByTap.get(tapId) ?? 0;
      const expected = Math.round((before - deducted) * 1000) / 1000;
      const actual = Math.round((finalTaps.get(tapId) ?? NaN) * 1000) / 1000;
      const drift = Math.abs(expected - actual) > 0.001;
      if (drift) driftCount++;
      console.log(`  ${tapId.slice(0, 8)}...  before=${before.toFixed(2)}oz  deducted=${deducted.toFixed(2)}oz  expected=${expected.toFixed(2)}oz  actual=${actual.toFixed(2)}oz  ${drift ? "❌ DRIFT" : "✓"}`);
    }

    // --- lost-transaction reconciliation ------------------------------------
    // Every tab this run created must be traceable to a real, current
    // server-side status — not just "we assume it's fine." A failed
    // lookup on a tab we ourselves created (404, network error) is
    // exactly what "lost" would look like, and must count against the
    // pass bar, not be waved through as "left open on purpose."
    let unaccountedCount = 0;
    const stillOpenOnPurpose: string[] = [];
    for (const [tabId, tracked] of tabRegistry) {
      if (tracked.state !== "open") continue;
      const res = await api<any>(`/api/tabs/${tabId}`);
      if (!res.ok) {
        unaccountedCount++;
        console.log(`  ❌ LOST: ${tracked.label} (${tabId}) — GET returned ${res.status}`);
        continue;
      }
      const status = (res.body as any).status;
      if (status === "PAID") markTab(tabId, "paid");
      else if (status === "CLOSED") markTab(tabId, "voided");
      else if (status === "OPEN") {
        tracked.state = "left-open-intentionally";
        stillOpenOnPurpose.push(`${tracked.label} (${tabId})`);
      } else {
        unaccountedCount++;
        console.log(`  ❌ LOST: ${tracked.label} (${tabId}) — unexpected status "${status}"`);
      }
    }
    console.log(
      `\nTab accounting: ${tabRegistry.size} tabs tracked, ${unaccountedCount} unaccounted for` +
        (stillOpenOnPurpose.length > 0 ? `, ${stillOpenOnPurpose.length} still open when the clock ran out (expected — not a failure)` : "") +
        "."
    );

    // --- summary -------------------------------------------------------------
    console.log("\n--- Summary ---------------------------------------------------------");
    console.log(`Elapsed: ${elapsedMs}ms`);
    console.log(`Requests sent: ${metrics.requestsSent}`);
    console.log(`Tables opened: ${metrics.tablesOpened}/${TABLE_COUNT}, bar tabs opened: ${metrics.barTabsOpened}/${BAR_TABS_PER_BARTENDER * BARTENDER_COUNT}`);
    console.log(`Order items added: ${metrics.orderItemsAdded}`);
    console.log(`Guest order-requests submitted: ${metrics.guestOrderRequestsSubmitted}, fulfilled: ${metrics.guestOrderRequestsFulfilled}`);
    console.log(`Checkouts: ${metrics.checkouts} (${metrics.splitCheckouts} split, ${metrics.cashCheckouts} cash)`);
    console.log(`Owner actions: ${metrics.ownerActions}`);
    console.log(`Wrong-password check correctly rejected: ${metrics.securityCheckPassed ? "yes" : "NO — FAIL"}`);
    console.log(`Expected rejections (contention): ${metrics.expectedRejections}`);
    console.log(`Unexpected failures: ${metrics.unexpectedFailures.length}`);
    if (metrics.unexpectedFailures.length > 0) {
      console.log("\nUnexpected failures (first 20):");
      for (const f of metrics.unexpectedFailures.slice(0, 20)) console.log(`  [${f.where}] status=${f.status} ${f.detail}`);
    }
    console.log(`Inventory drift: ${driftCount} of ${baseline.size} taps`);
    console.log(`\nTable numbers used this run: ${TABLE_BASE}-${TABLE_BASE + TABLE_COUNT - 1}`);

    const pass = metrics.unexpectedFailures.length === 0 && driftCount === 0 && unaccountedCount === 0 && metrics.securityCheckPassed;
    console.log(`\n${pass ? "✅ PASS" : "❌ FAIL"}`);
    await teardownStaffAccount(creds);
    process.exit(pass ? 0 : 1);
  } catch (err) {
    await teardownStaffAccount(creds).catch(() => {});
    throw err;
  }
}

main().catch((err) => {
  console.error("Stress test crashed:", err);
  process.exit(1);
});
