// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { BackupService } from "./BackupService.js";
import { UsbSyncService } from "./UsbSyncService.js";
import { realPgDump, realPgRestore } from "./pgDump.js";
import { realListVolumes, realSyncToVolume } from "./usbVolumes.js";

export { BackupService, type BackupInfo, InvalidBackupFilenameError, BackupFileNotFoundError } from "./BackupService.js";
export { UsbSyncService } from "./UsbSyncService.js";
export { BackupEncryptionKeyError, BackupDecryptionError } from "./backupEncryption.js";

let backupService: BackupService | null = null;
let usbSyncService: UsbSyncService | null = null;

export function getBackupService(): BackupService {
  if (!backupService) {
    backupService = new BackupService({
      backupDir: process.env.BACKUP_DIR ?? "/var/backups/pos",
      databaseUrl: process.env.DATABASE_URL ?? "",
      encryptionKey: process.env.BACKUP_ENCRYPTION_KEY,
      runDump: realPgDump,
      runRestore: realPgRestore,
      intervalMs: process.env.BACKUP_INTERVAL_MS ? Number(process.env.BACKUP_INTERVAL_MS) : undefined,
    });
  }
  return backupService;
}

export function getUsbSyncService(): UsbSyncService {
  if (!usbSyncService) {
    const backup = getBackupService();
    usbSyncService = new UsbSyncService({
      mountRoots: (process.env.USB_MOUNT_ROOTS ?? "/media,/mnt").split(",").map((s) => s.trim()).filter(Boolean),
      listVolumes: realListVolumes,
      syncToVolume: realSyncToVolume,
      getLatestEncryptedBackupPath: () => backup.latestEncryptedBackupPath(),
      pollIntervalMs: process.env.USB_SYNC_POLL_MS ? Number(process.env.USB_SYNC_POLL_MS) : undefined,
    });
  }
  return usbSyncService;
}

/** Test hooks: inject specific instances (e.g. with fake runners), and clear the cached singletons so the next getter rebuilds from env. */
export function setBackupService(s: BackupService): void {
  backupService = s;
}
export function setUsbSyncService(s: UsbSyncService): void {
  usbSyncService = s;
}
export function resetBackupSubsystem(): void {
  backupService = null;
  usbSyncService = null;
}

/** Set BACKUP_ENABLED=false to disable both the hourly schedule and every pre-action backup below (e.g. this repo's own dev/CI environment, which has no pg_dump binary installed at all). */
export function isBackupEnabled(): boolean {
  return process.env.BACKUP_ENABLED !== "false";
}

/**
 * Takes an immediate backup before a risky, hard-to-undo action — a
 * real safety net alongside the hourly schedule, not a replacement for
 * it. Called from requirePrivilege() (every privileged action, restore
 * included, since restore is itself gated by DB_RESTORE) — see that
 * middleware for exactly when.
 *
 * Never throws and never blocks the action it's protecting: a failed
 * pre-action backup is logged and the caller proceeds anyway, matching
 * every other supplementary subsystem in this codebase (the hourly
 * schedule above, MQTT scale telemetry). Deliberately awaited by
 * callers rather than fire-and-forget, though — the whole point is a
 * backup that exists *before* the action runs, so the ~200ms this adds
 * to a privileged call is a deliberate tradeoff, not an oversight.
 */
export async function backupBeforeRiskyAction(label: string): Promise<void> {
  if (!isBackupEnabled()) return;
  try {
    await getBackupService().runBackupOnce();
  } catch (err) {
    console.error(`[backup] Pre-action backup failed before "${label}":`, err);
  }
}

/**
 * Boots hourly local backups and USB mirror-sync. Supplementary,
 * same as MQTT scale telemetry (see mqtt/index.ts) — a problem here must
 * never block or crash core POS startup. Set BACKUP_ENABLED=false to
 * disable both entirely, and every pre-action backup too (see
 * backupBeforeRiskyAction above) — e.g. a bare local dev sandbox with no
 * postgresql-client installed. tests/setup.ts forces this off
 * unconditionally for the test suite itself, regardless of what's on
 * PATH (see that file for why).
 *
 * USB sync specifically stays off — logged, not silently — until
 * BACKUP_ENCRYPTION_KEY is configured: writing an *unencrypted* backup
 * to removable media would be a worse outcome than not syncing at all.
 */
export function startBackupSubsystem(): { stop: () => void } | null {
  if (!isBackupEnabled()) return null;

  const backup = getBackupService();
  backup.start();
  console.log(`[backup] Hourly local backups enabled -> ${process.env.BACKUP_DIR ?? "/var/backups/pos"}`);

  let usbSync: UsbSyncService | null = null;
  if (process.env.BACKUP_ENCRYPTION_KEY) {
    usbSync = getUsbSyncService();
    usbSync.start();
    console.log("[backup] USB sync enabled — will mirror the latest encrypted backup to any newly-inserted volume.");
  } else {
    console.warn("[backup] USB sync disabled: BACKUP_ENCRYPTION_KEY is not set.");
  }

  return {
    stop: () => {
      backup.stop();
      usbSync?.stop();
    },
  };
}
