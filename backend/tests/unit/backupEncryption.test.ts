// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  encryptFile,
  decryptFile,
  BackupEncryptionKeyError,
  BackupDecryptionError,
} from "../../src/backup/backupEncryption.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "freebeer-backup-enc-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function validKey(): string {
  return randomBytes(32).toString("base64");
}

describe("backupEncryption", () => {
  it("round-trips arbitrary binary content exactly", async () => {
    const key = validKey();
    const plaintext = randomBytes(4096);
    const inputPath = path.join(dir, "backup.dump");
    const encryptedPath = path.join(dir, "backup.dump.enc");
    const decryptedPath = path.join(dir, "backup.dump.decrypted");
    await writeFile(inputPath, plaintext);

    await encryptFile(inputPath, encryptedPath, key);
    await decryptFile(encryptedPath, decryptedPath, key);

    expect(await readFile(decryptedPath)).toEqual(plaintext);
  });

  it("produces a different ciphertext (different IV) each time, even for identical plaintext", async () => {
    const key = validKey();
    const inputPath = path.join(dir, "backup.dump");
    await writeFile(inputPath, "identical content");

    await encryptFile(inputPath, path.join(dir, "a.enc"), key);
    await encryptFile(inputPath, path.join(dir, "b.enc"), key);

    const a = await readFile(path.join(dir, "a.enc"));
    const b = await readFile(path.join(dir, "b.enc"));
    expect(a.equals(b)).toBe(false);
  });

  it("refuses to decrypt with the wrong key", async () => {
    const inputPath = path.join(dir, "backup.dump");
    const encryptedPath = path.join(dir, "backup.dump.enc");
    await writeFile(inputPath, "secret tab data");
    await encryptFile(inputPath, encryptedPath, validKey());

    await expect(decryptFile(encryptedPath, path.join(dir, "out"), validKey())).rejects.toThrow(
      BackupDecryptionError
    );
  });

  it("detects tampering (auth tag mismatch) rather than silently returning corrupted data", async () => {
    const key = validKey();
    const inputPath = path.join(dir, "backup.dump");
    const encryptedPath = path.join(dir, "backup.dump.enc");
    await writeFile(inputPath, "secret tab data");
    await encryptFile(inputPath, encryptedPath, key);

    const bytes = await readFile(encryptedPath);
    bytes[bytes.length - 1] ^= 0xff; // flip a bit in the ciphertext tail
    await writeFile(encryptedPath, bytes);

    await expect(decryptFile(encryptedPath, path.join(dir, "out"), key)).rejects.toThrow(BackupDecryptionError);
  });

  it("rejects a missing encryption key", async () => {
    await writeFile(path.join(dir, "backup.dump"), "x");
    await expect(
      encryptFile(path.join(dir, "backup.dump"), path.join(dir, "out.enc"), undefined)
    ).rejects.toThrow(BackupEncryptionKeyError);
  });

  it("rejects a key that isn't exactly 32 bytes when base64-decoded", async () => {
    await writeFile(path.join(dir, "backup.dump"), "x");
    const tooShort = Buffer.from("short").toString("base64");
    await expect(
      encryptFile(path.join(dir, "backup.dump"), path.join(dir, "out.enc"), tooShort)
    ).rejects.toThrow(BackupEncryptionKeyError);
  });

  it("rejects a truncated/too-short encrypted file instead of throwing an unrelated crypto error", async () => {
    const key = validKey();
    await writeFile(path.join(dir, "tiny.enc"), "ab");
    await expect(decryptFile(path.join(dir, "tiny.enc"), path.join(dir, "out"), key)).rejects.toThrow(
      BackupDecryptionError
    );
  });
});
