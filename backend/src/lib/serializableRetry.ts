// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Prisma } from "@prisma/client";

// Postgres's SERIALIZABLE isolation (which every payment-ledger write in
// this codebase uses) is explicitly designed around the caller retrying:
// it detects conflicts by checking read/write dependencies between
// concurrently-committing transactions, and aborts whichever one loses —
// even when the two transactions touch logically unrelated rows, since
// the conflict check is predicate-based, not just row-based. Postgres's
// own docs are direct about this: an application using SERIALIZABLE
// "will need to be able to retry transactions that fail due to
// serialization failures." P2002 (unique constraint) is included too:
// getOrCreatePendingTransaction's create() can lose a race on the
// idempotencyKey unique index against a concurrent identical retry —
// retrying finds the winner's now-committed row instead of erroring.
const RETRYABLE_CODES = new Set(["P2034", "P2002"]);

function isRetryable(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && RETRYABLE_CODES.has(err.code);
}

/**
 * Retries `fn` a few times if it fails with a Postgres serialization
 * conflict or a unique-constraint race, with a short randomized backoff
 * so competing retries don't just collide again in lockstep. After the
 * final attempt, the original error propagates unchanged.
 */
export async function withSerializableRetry<T>(fn: () => Promise<T>, maxAttempts = 12): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isRetryable(err) || attempt === maxAttempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 15 * attempt));
    }
  }
  throw lastError;
}
