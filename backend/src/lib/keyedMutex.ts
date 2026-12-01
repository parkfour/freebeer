// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

const queues = new Map<string, Promise<unknown>>();

/**
 * Serializes concurrent calls that share the same key within this
 * process: a call for a key already in flight waits for the previous one
 * to finish (success or failure) before its own `fn` runs. This is what
 * closes the gap that idempotency keys alone don't cover — two
 * concurrent requests against the *same* payment transaction using two
 * *different* idempotency keys (e.g. a client that generates a fresh key
 * per attempt instead of reusing one for a retry) would otherwise both
 * pass a "what state is this in" read before either one writes, and both
 * genuinely call the processor. Keying the mutex on transactionId closes
 * that regardless of what idempotency key each caller used.
 *
 * This is an in-process lock, correct for this system's actual
 * deployment model (a single Node process per venue, no horizontal
 * scaling — see ARCHITECTURE.md) but NOT a substitute for a distributed
 * lock if that ever changes.
 */
export function withKeyedMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const result = previous.then(fn, fn);
  queues.set(key, result.catch(() => {}));
  return result;
}
