// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.join(__dirname, "..", ".env.test"), override: true, quiet: true });

// Forced regardless of what .env.test (untracked, per-developer) says —
// verified 2026-09-01 that Vitest's own automatic env loading pulls in ANY
// key from a developer's untracked backend/.env that .env.test doesn't
// also set, even though only .env.test is meant to apply here. A real
// PAYMENT_PROVIDER=STRIPE_TERMINAL (+ a real secret key) in a developer's
// own .env silently leaked into every test run this way, making genuine
// calls to the live Stripe API and hanging every payment test. The whole
// suite must run against the credential-free MockAdapter, no exceptions.
process.env.PAYMENT_PROVIDER = "MOCK";
delete process.env.PAYMENT_PROVIDER_CONFIG;

// Same reasoning, same fix, for guest self-checkout's independent
// provider switch — forced off so the suite runs against the
// credential-free WEB_WALLET mock regardless of a developer's own
// untracked .env. Tests that specifically want Stripe-mode guest
// checkout override these locally (see guestStripeCheckoutRoutes.test.ts).
delete process.env.GUEST_PAYMENT_PROVIDER;
delete process.env.GUEST_PAYMENT_PROVIDER_CONFIG;

// Same reasoning, same fix: requirePrivilege() now takes a real backup
// before every privileged action (backupBeforeRiskyAction). Without this
// forced off, every existing test exercising a requirePrivilege()-gated
// route would attempt a real pg_dump via the lazily-constructed
// getBackupService() singleton — which fails (or spams console.error) in
// any environment without postgresql-client on PATH, including this
// repo's own dev/CI sandbox. Tests that specifically want to prove the
// hook fires override this locally with setBackupService() + a fake
// runner, same pattern already used by adminBackup.test.ts.
process.env.BACKUP_ENABLED = "false";

// Deterministic "venue" time zone (business dates follow the server's local
// zone, see src/lib/businessDate.ts): otherwise a fixture at 00:00 UTC lands
// on a different day on a developer's machine than in CI. Tests that are
// about time zones set process.env.TZ themselves; Node applies it at once.
process.env.TZ = "UTC";
