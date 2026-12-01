// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One-off, manual verification of USB backup sync (backend/src/backup/
 * UsbSyncService.ts) against a REAL mounted filesystem — the existing
 * unit tests (UsbSyncService.test.ts) inject fake listVolumes/syncToVolume
 * functions, which proves the polling/insertion-detection LOGIC but never
 * exercises the real realListVolumes/realSyncToVolume (usbVolumes.ts)
 * against an actual OS mount. Meant to be driven by scripts/verify-usb-sync.sh,
 * which creates a loop-device-backed filesystem to stand in for a real USB
 * stick (see that script for why: no physical drive was on hand).
 *
 * This narrows, but does not close, ARCHITECTURE.md's "USB automount paths
 * vary by host" Known Gap: it proves the copy/detection code genuinely
 * works against a real mount, not just fakes — it does NOT prove any given
 * target host's own automount tool (udisks2 or otherwise) places a real
 * USB stick's mount point under one of USB_MOUNT_ROOTS. That part is still
 * only verifiable on the real target hardware.
 *
 * Usage: tsx scripts/verify-usb-sync.ts <mountRoot> <backupDir> <encryptionKeyBase64> <databaseUrl> <waitSeconds>
 */
import { BackupService } from "../backend/src/backup/BackupService.js";
import { UsbSyncService } from "../backend/src/backup/UsbSyncService.js";
import { realPgDump, realPgRestore } from "../backend/src/backup/pgDump.js";
import { realListVolumes, realSyncToVolume } from "../backend/src/backup/usbVolumes.js";
import { readFile } from "node:fs/promises";
import { decryptFile } from "../backend/src/backup/backupEncryption.js";
import path from "node:path";
import { tmpdir } from "node:os";

const [mountRoot, backupDir, encryptionKey, databaseUrl, waitSecondsRaw] = process.argv.slice(2);
if (!mountRoot || !backupDir || !encryptionKey || !databaseUrl || !waitSecondsRaw) {
  console.error("Usage: tsx verify-usb-sync.ts <mountRoot> <backupDir> <encryptionKeyBase64> <databaseUrl> <waitSeconds>");
  process.exit(2);
}
const waitSeconds = Number(waitSecondsRaw);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const backup = new BackupService({
    backupDir,
    databaseUrl,
    encryptionKey,
    runDump: realPgDump,
    runRestore: realPgRestore,
  });

  console.log(`[1/5] Running a real pg_dump + AES-256-GCM encryption against ${databaseUrl.replace(/:[^:@]*@/, ":***@")} ...`);
  const info = await backup.runBackupOnce();
  console.log(`      Wrote ${info.filename} (${info.sizeBytes} bytes), plus its .dump.enc sibling.`);

  const usbSync = new UsbSyncService({
    mountRoots: [mountRoot],
    listVolumes: realListVolumes,
    syncToVolume: realSyncToVolume,
    getLatestEncryptedBackupPath: () => backup.latestEncryptedBackupPath(),
  });

  console.log(`[2/5] Establishing baseline (nothing should be mounted under ${mountRoot} yet)...`);
  const baseline = await usbSync.pollOnce();
  if (baseline.length !== 0) {
    console.error(`FAIL: baseline poll wrote to ${baseline.length} volume(s) — expected 0. Something was already mounted under ${mountRoot}.`);
    process.exit(1);
  }
  console.log("      OK — baseline is empty, as expected.");

  console.log(`[3/5] Waiting ${waitSeconds}s for the simulated USB drive to be mounted under ${mountRoot} (see verify-usb-sync.sh)...`);
  await sleep(waitSeconds * 1000);

  console.log("[4/5] Polling again — this should detect the newly-mounted volume and mirror the encrypted backup to it...");
  const written = await usbSync.pollOnce();
  if (written.length !== 1) {
    console.error(`FAIL: expected exactly 1 newly-synced volume, got ${written.length}: ${JSON.stringify(written)}`);
    process.exit(1);
  }
  console.log(`      OK — synced to ${written[0]}`);

  console.log("[5/5] Verifying the synced file on the simulated USB drive actually decrypts back to the original dump...");
  const decryptedPath = path.join(tmpdir(), `verify-usb-sync-decrypted-${Date.now()}.dump`);
  await decryptFile(written[0], decryptedPath, encryptionKey);
  const [original, roundTripped] = await Promise.all([readFile(info.path), readFile(decryptedPath)]);
  if (!original.equals(roundTripped)) {
    console.error("FAIL: the file synced to the simulated USB drive does not decrypt back to the original backup byte-for-byte.");
    process.exit(1);
  }
  console.log(`      OK — ${roundTripped.length} bytes match the original pg_dump exactly.`);

  console.log("\nPASS: UsbSyncService + realListVolumes/realSyncToVolume genuinely detected a new mount and mirrored a real, valid encrypted backup onto it.");
}

main().catch((err) => {
  console.error("FAIL (unexpected error):", err);
  process.exit(1);
});
