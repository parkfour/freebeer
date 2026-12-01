#!/usr/bin/env tsx
// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

// Phase 4, Milestone 3: concurrent load test against a REAL RUNNING
// backend (not an in-process test — this hits actual HTTP endpoints and
// keeps real Socket.io connections open, the same way real devices
// would). Simulates 20 concurrent guest phones placing menu orders and 4
// bartender terminals rapidly creating/splitting/paying out tabs (plus
// draining the guest order-request queue those phones feed), then
// verifies two things a real taproom actually cares about under load:
//
//   1. Zero *unexpected* transaction failures (a 500, a network error, an
//      exception) — a 409 for insufficient tap volume or an
//      already-resolved guest request is a CORRECT outcome of contention,
//      not a failure, and is counted separately.
//   2. Zero inventory drift: every tap's actual remaining_oz at the end
//      exactly matches baseline minus every volumeOz this run's requests
//      actually, successfully deducted — proving the atomic conditional
//      UPDATE in orderService.addOrderItemsToTab holds under real
//      concurrent load, not just the lower-concurrency in-process
//      raceCondition.test.ts.
//
// Requires a running backend with SEEDED taps/items (this script can't
// create items — there's no API for that, only Prisma seeding) — run
// `npm run db:seed` first if GET /api/taps or /api/items comes back
// empty of pourable drafts.
//
// Usage:
//   npm run stress-test
//   npm run stress-test -- --host=http://localhost:4000 --phones=20 --bartenders=4 --duration=20000
//
// Exit code 0 = pass (0 unexpected failures, 0 drift), 1 = fail.

import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";

// --- CLI args --------------------------------------------------------------

const args = process.argv.slice(2);
function flag(name: string, fallback: string): string {
  const match = args.find((a) => a.startsWith(`--${name}=`));
  return match ? match.split("=").slice(1).join("=") : fallback;
}

const HOST = flag("host", process.env.STRESS_TEST_HOST ?? "http://localhost:4000");
const PHONE_COUNT = Number(flag("phones", "20"));
const BARTENDER_COUNT = Number(flag("bartenders", "4"));
const DURATION_MS = Number(flag("duration", "20000"));
const ROUNDS_PER_PHONE = Number(flag("rounds-per-phone", "4"));

// A dedicated block of table numbers for this run, so it never collides
// with real data or another run's fixtures — same convention this
// project's own tests use for tap/table numbers.
const TABLE_BASE = 800000 + Math.floor(Math.random() * 100000);

// --- tiny HTTP client --------------------------------------------------------

interface ApiResult<T> {
  ok: boolean;
  status: number;
  body: T | { error?: string };
}

async function api<T = unknown>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const res = await fetch(`${HOST}${path}`, {
    ...init,
    // Merged, not overwritten: spreading ...init before this would let any
    // caller-supplied `headers` (e.g. Idempotency-Key) silently replace
    // Content-Type entirely, which stops express.json() from parsing the
    // body at all — a real bug this script hit against itself on the
    // first run (every preauth/split-checkout call has its own headers).
    headers: { "Content-Type": "application/json", ...(init?.headers as Record<string, string> | undefined) },
  });
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}

// --- metrics -----------------------------------------------------------------

interface UnexpectedFailure {
  where: string;
  status: number;
  detail: string;
}

const metrics = {
  requestsSent: 0,
  unexpectedFailures: [] as UnexpectedFailure[],
  expectedRejections: 0, // e.g. insufficient volume, an already-resolved guest request — correct outcomes of contention, not bugs
  phoneTabsStarted: 0,
  phoneOrdersSubmitted: 0,
  bartenderTabsCreated: 0,
  bartenderDirectOrderItems: 0,
  bartenderCheckouts: 0,
  bartenderSplitCheckouts: 0,
  guestRequestsFulfilled: 0,
};

// tapId -> total oz this run deducted from it (via any path — direct
// staff add, or a fulfilled guest request), for the final drift check.
const deductedByTap = new Map<string, number>();

function recordDeduction(tapId: string | null, volumeOz: number | null): void {
  if (!tapId || !volumeOz) return;
  deductedByTap.set(tapId, (deductedByTap.get(tapId) ?? 0) + volumeOz);
}

function recordUnexpected(where: string, status: number, detail: string): void {
  metrics.unexpectedFailures.push({ where, status, detail });
}

// --- menu / pourable variants -------------------------------------------------

interface PourableVariant {
  id: string;
  volumeOz: number;
  tapId: string;
}

async function loadPourableVariants(): Promise<PourableVariant[]> {
  const itemsRes = await api<any[]>("/api/items?category=DRAFT");
  if (!itemsRes.ok) {
    throw new Error(`GET /api/items?category=DRAFT failed with ${itemsRes.status}`);
  }
  const variants: PourableVariant[] = [];
  for (const item of itemsRes.body as any[]) {
    for (const v of item.variants ?? []) {
      if (v.associatedTapId && v.volumeOz > 0) {
        variants.push({ id: v.id, volumeOz: v.volumeOz, tapId: v.associatedTapId });
      }
    }
  }
  return variants;
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// --- guest phone worker --------------------------------------------------------

async function runPhoneWorker(index: number, pourable: PourableVariant[]): Promise<void> {
  const tableNumber = TABLE_BASE + index;
  const socket: Socket = io(HOST, { transports: ["websocket"], forceNew: true });
  await new Promise<void>((resolve) => {
    socket.on("connect", () => resolve());
    socket.on("connect_error", () => resolve()); // don't hang the whole run on one bad socket
  });

  metrics.requestsSent++;
  const tabRes = await api<{ tab: { id: string } }>(`/api/guest/tables/${tableNumber}/tab`, {
    method: "POST",
    body: JSON.stringify({ tabName: `Stress Phone ${index}` }),
  });
  if (!tabRes.ok) {
    recordUnexpected(`phone[${index}] start tab`, tabRes.status, JSON.stringify(tabRes.body));
    socket.disconnect();
    return;
  }
  metrics.phoneTabsStarted++;
  const tabId = (tabRes.body as any).tab.id;

  for (let round = 0; round < ROUNDS_PER_PHONE; round++) {
    const variant = pickRandom(pourable);
    metrics.requestsSent++;
    const res = await api(`/api/guest/tabs/${tabId}/order-requests`, {
      method: "POST",
      body: JSON.stringify({ variantIds: [variant.id], clientRequestId: randomUUID() }),
    });
    if (res.ok) {
      metrics.phoneOrdersSubmitted++;
    } else {
      // A guest submitting to its own freshly-opened, never-closed tab
      // should never see a rejection — any non-2xx here is a real bug.
      recordUnexpected(`phone[${index}] order-request`, res.status, JSON.stringify(res.body));
    }
    await sleep(Math.random() * 150);
  }

  socket.disconnect();
}

// --- bartender terminal worker -------------------------------------------------

async function runBartenderWorker(index: number, pourable: PourableVariant[], stopAt: number): Promise<void> {
  while (Date.now() < stopAt) {
    await bartenderCreateAndCheckoutTab(index, pourable);
    await drainGuestOrderRequestQueue(index, pourable, 3);
    await sleep(Math.random() * 100);
  }
}

async function bartenderCreateAndCheckoutTab(index: number, pourable: PourableVariant[]): Promise<void> {
  metrics.requestsSent++;
  const createRes = await api<{ id: string }>("/api/tabs", {
    method: "POST",
    body: JSON.stringify({ tabName: `Bartender ${index} Tab` }),
  });
  if (!createRes.ok) {
    recordUnexpected(`bartender[${index}] create tab`, createRes.status, JSON.stringify(createRes.body));
    return;
  }
  metrics.bartenderTabsCreated++;
  const tabId = (createRes.body as any).id;

  const shareCount = 1 + Math.floor(Math.random() * 3); // 1..3 items on the tab
  const chosen: PourableVariant[] = [];
  let amount = 0;
  for (let i = 0; i < shareCount; i++) {
    const variant = pickRandom(pourable);
    chosen.push(variant);
  }

  metrics.requestsSent++;
  const itemsRes = await api<any[]>(`/api/tabs/${tabId}/order-items`, {
    method: "POST",
    body: JSON.stringify({ variantIds: chosen.map((v) => v.id) }),
  });
  if (itemsRes.status === 409) {
    metrics.expectedRejections++; // insufficient volume under contention — correct behavior, not a bug
    return;
  }
  if (!itemsRes.ok) {
    recordUnexpected(`bartender[${index}] order-items`, itemsRes.status, JSON.stringify(itemsRes.body));
    return;
  }
  metrics.bartenderDirectOrderItems += chosen.length;
  for (const oi of itemsRes.body as any[]) {
    recordDeduction(oi.variant?.associatedTapId ?? oi.variant?.associatedTap?.id ?? null, oi.volumeOzDeducted);
    amount += Number(oi.price);
  }
  amount = Math.max(amount, 1); // preauth requires a positive amount even if pricing rounds to 0

  const splitting = Math.random() < 0.4;
  if (splitting) {
    metrics.requestsSent++;
    const res = await api(`/api/tabs/${tabId}/split-checkout`, {
      method: "POST",
      headers: { "Idempotency-Key": randomUUID() },
      body: JSON.stringify({ amount, shareCount: 2 + Math.floor(Math.random() * 3) }),
    });
    if (res.ok) metrics.bartenderSplitCheckouts++;
    else recordUnexpected(`bartender[${index}] split-checkout`, res.status, JSON.stringify(res.body));
    return;
  }

  metrics.requestsSent++;
  const preauthRes = await api(`/api/tabs/${tabId}/preauth`, {
    method: "POST",
    headers: { "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ amount }),
  });
  if (!preauthRes.ok) {
    recordUnexpected(`bartender[${index}] preauth`, preauthRes.status, JSON.stringify(preauthRes.body));
    return;
  }
  metrics.requestsSent++;
  const checkoutRes = await api(`/api/tabs/${tabId}/checkout`, {
    method: "POST",
    headers: { "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ tip: 0 }),
  });
  if (checkoutRes.ok) metrics.bartenderCheckouts++;
  else recordUnexpected(`bartender[${index}] checkout`, checkoutRes.status, JSON.stringify(checkoutRes.body));
}

/** The bartender's other real job: clear PENDING guest order-requests — this is what actually deducts volume for the phones' orders, and the two workloads racing over the same taps/requests is the point. */
async function drainGuestOrderRequestQueue(index: number, _pourable: PourableVariant[], max: number): Promise<void> {
  metrics.requestsSent++;
  const pendingRes = await api<any[]>("/api/order-requests");
  if (!pendingRes.ok) {
    recordUnexpected(`bartender[${index}] list pending`, pendingRes.status, JSON.stringify(pendingRes.body));
    return;
  }
  const pending = (pendingRes.body as any[]).slice(0, max);
  for (const request of pending) {
    metrics.requestsSent++;
    const res = await api<any>(`/api/order-requests/${request.id}/fulfill`, { method: "PATCH" });
    if (res.status === 409) {
      metrics.expectedRejections++; // insufficient volume, or another bartender worker already resolved this one
      continue;
    }
    if (!res.ok) {
      recordUnexpected(`bartender[${index}] fulfill`, res.status, JSON.stringify(res.body));
      continue;
    }
    metrics.guestRequestsFulfilled++;
    // The fulfill response is the updated GuestOrderRequest itself
    // (guestOrderRequestInclude includes `variant`, not an expanded
    // `orderItem` — orderItemId is just the raw FK string), so the
    // variant/tap/volume this deducted comes from request.variant, not
    // from a nonexistent request.orderItem.variant.
    const fulfilled = res.body as any;
    recordDeduction(fulfilled.variant?.associatedTapId ?? null, fulfilled.variant?.volumeOz ?? null);
  }
}

/** After the timed load stops, clear whatever's still pending so the final inventory reconciliation isn't skewed by in-flight guest requests. */
async function finalDrain(pourable: PourableVariant[]): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const pendingRes = await api<any[]>("/api/order-requests");
    if (!pendingRes.ok || (pendingRes.body as any[]).length === 0) return;
    await drainGuestOrderRequestQueue(-1, pourable, (pendingRes.body as any[]).length);
  }
}

// --- main ----------------------------------------------------------------------

async function main(): Promise<void> {
  console.log(`freebeer stress test`);
  console.log(`  host: ${HOST}`);
  console.log(`  phones: ${PHONE_COUNT}, bartender terminals: ${BARTENDER_COUNT}, duration: ${DURATION_MS}ms`);
  console.log("");

  const pourable = await loadPourableVariants();
  if (pourable.length === 0) {
    console.error("No pourable DRAFT variants found (GET /api/items?category=DRAFT). Run `npm run db:seed` first.");
    process.exit(1);
  }

  const tapIds = [...new Set(pourable.map((v) => v.tapId))];
  const tapsRes = await api<any[]>("/api/taps");
  if (!tapsRes.ok) {
    console.error(`GET /api/taps failed with ${tapsRes.status}`);
    process.exit(1);
  }
  const baseline = new Map<string, number>();
  for (const tap of tapsRes.body as any[]) {
    if (tapIds.includes(tap.id)) baseline.set(tap.id, tap.remainingOz);
  }

  console.log(`Loaded ${pourable.length} pourable variants across ${baseline.size} taps. Starting load...`);
  const startedAt = Date.now();
  const stopAt = startedAt + DURATION_MS;

  const phoneWorkers = Array.from({ length: PHONE_COUNT }, (_, i) => runPhoneWorker(i, pourable));
  const bartenderWorkers = Array.from({ length: BARTENDER_COUNT }, (_, i) =>
    runBartenderWorker(i, pourable, stopAt)
  );

  const results = await Promise.allSettled([...phoneWorkers, ...bartenderWorkers]);
  for (const result of results) {
    if (result.status === "rejected") {
      recordUnexpected("worker", 0, result.reason instanceof Error ? result.reason.message : String(result.reason));
    }
  }

  console.log("Load finished, draining any remaining pending guest order-requests...");
  await finalDrain(pourable);

  const elapsedMs = Date.now() - startedAt;

  // --- inventory drift check -------------------------------------------------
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
    console.log(
      `  ${tapId.slice(0, 8)}...  before=${before.toFixed(2)}oz  deducted=${deducted.toFixed(2)}oz  expected=${expected.toFixed(2)}oz  actual=${actual.toFixed(2)}oz  ${drift ? "❌ DRIFT" : "✓"}`
    );
  }

  // --- summary -----------------------------------------------------------------
  console.log("\n--- Summary ---------------------------------------------------------");
  console.log(`Elapsed: ${elapsedMs}ms`);
  console.log(`Requests sent: ${metrics.requestsSent}`);
  console.log(`Phones: ${metrics.phoneTabsStarted}/${PHONE_COUNT} tabs started, ${metrics.phoneOrdersSubmitted} orders submitted`);
  console.log(
    `Bartenders: ${metrics.bartenderTabsCreated} tabs created, ${metrics.bartenderDirectOrderItems} order-items added, ` +
      `${metrics.bartenderCheckouts} checkouts, ${metrics.bartenderSplitCheckouts} split-checkouts, ` +
      `${metrics.guestRequestsFulfilled} guest requests fulfilled`
  );
  console.log(`Expected rejections (contention — insufficient volume / already-resolved): ${metrics.expectedRejections}`);
  console.log(`Unexpected failures: ${metrics.unexpectedFailures.length}`);
  if (metrics.unexpectedFailures.length > 0) {
    console.log("\nUnexpected failures (first 20):");
    for (const f of metrics.unexpectedFailures.slice(0, 20)) {
      console.log(`  [${f.where}] status=${f.status} ${f.detail}`);
    }
  }
  console.log(`Inventory drift: ${driftCount} of ${baseline.size} taps`);

  const pass = metrics.unexpectedFailures.length === 0 && driftCount === 0;
  console.log(`\n${pass ? "✅ PASS" : "❌ FAIL"} — 0 transaction failures and 0 inventory drift is the bar.`);
  process.exit(pass ? 0 : 1);
}

main().catch((err) => {
  console.error("Stress test crashed:", err);
  process.exit(1);
});
