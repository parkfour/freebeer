// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

const SALT_LENGTH = 16;
const KEY_LENGTH = 64;
const ALGORITHM_TAG = "scrypt";

/**
 * Staff password hashing — the first credential-hashing code in this
 * codebase (no bcrypt/argon2 dependency anywhere). Uses Node's built-in
 * `crypto.scrypt` rather than adding a native-binding dependency: this
 * repo's own `frontend/Dockerfile` already documents real native-binding/
 * musl packaging pain on Alpine, and `backupEncryption.ts` already
 * established `node:crypto` as this codebase's tool of choice for this
 * class of problem.
 *
 * Stored as one self-describing string — "scrypt$<saltHex>$<hashHex>" —
 * so a future algorithm change doesn't silently break comparisons against
 * rows hashed under the old one; `verifyPassword` reads the tag rather
 * than assuming.
 */
export class UnsupportedPasswordHashError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedPasswordHashError";
  }
}

export async function hashPassword(plaintext: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const derived = (await scryptAsync(plaintext, salt, KEY_LENGTH)) as Buffer;
  return `${ALGORITHM_TAG}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

/** Verifies a plaintext password against a stored hash from hashPassword(). Uses a timing-safe comparison — the same care already taken in backupEncryption.ts. */
export async function verifyPassword(plaintext: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== ALGORITHM_TAG) {
    throw new UnsupportedPasswordHashError(`Stored password hash is not in the expected "${ALGORITHM_TAG}$salt$hash" format.`);
  }
  const [, saltHex, hashHex] = parts;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");

  const derived = (await scryptAsync(plaintext, salt, expected.length)) as Buffer;
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}
