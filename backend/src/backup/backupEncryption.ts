// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;

/** BACKUP_ENCRYPTION_KEY is missing, or doesn't decode to a real 32-byte key. There is deliberately no passphrase-derivation fallback here — an operator-managed random key is simpler to reason about and audit than a KDF with salt-storage of its own. */
export class BackupEncryptionKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupEncryptionKeyError";
  }
}

/** The ciphertext's authentication tag didn't verify — the file is corrupted or was tampered with. Never returns partially-decrypted data. */
export class BackupDecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupDecryptionError";
  }
}

function loadKey(rawKey: string | undefined): Buffer {
  if (!rawKey) {
    throw new BackupEncryptionKeyError(
      "BACKUP_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32"
    );
  }
  let key: Buffer;
  try {
    key = Buffer.from(rawKey, "base64");
  } catch {
    throw new BackupEncryptionKeyError("BACKUP_ENCRYPTION_KEY is not valid base64.");
  }
  if (key.length !== KEY_LENGTH) {
    throw new BackupEncryptionKeyError(
      `BACKUP_ENCRYPTION_KEY must decode (base64) to exactly ${KEY_LENGTH} bytes; got ${key.length}. Generate one with: openssl rand -base64 32`
    );
  }
  return key;
}

/**
 * Encrypts a file with AES-256-GCM: a fresh random IV per call, output
 * laid out as `[12-byte IV][16-byte auth tag][ciphertext]` so decryption
 * needs nothing beyond the key and this one file. Losing the key means
 * the backup is permanently unrecoverable — there is no key-rotation or
 * recovery workflow here, the same tradeoff as any self-managed
 * encryption key. This is what USB backup sync writes to removable
 * media; the plaintext dump never leaves local disk.
 */
export async function encryptFile(inputPath: string, outputPath: string, rawKey: string | undefined): Promise<void> {
  const key = loadKey(rawKey);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const plaintext = await readFile(inputPath);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  await writeFile(outputPath, Buffer.concat([iv, authTag, ciphertext]));
}

/** Decrypts a file written by encryptFile(). Throws BackupDecryptionError (never returns partial data) if the auth tag doesn't verify — a corrupted or tampered file. */
export async function decryptFile(inputPath: string, outputPath: string, rawKey: string | undefined): Promise<void> {
  const key = loadKey(rawKey);
  const data = await readFile(inputPath);
  if (data.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new BackupDecryptionError(`${inputPath} is too short to be a valid encrypted backup.`);
  }
  const iv = data.subarray(0, IV_LENGTH);
  const authTag = data.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = data.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  try {
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    await writeFile(outputPath, plaintext);
  } catch (err) {
    throw new BackupDecryptionError(
      `Could not decrypt ${inputPath}: ${err instanceof Error ? err.message : String(err)} (wrong key, or the file is corrupted/tampered with).`
    );
  }
}
