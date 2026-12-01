// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  isBackupEnabled,
  backupBeforeRiskyAction,
  startBackupSubsystem,
  setBackupService,
  setUsbSyncService,
  resetBackupSubsystem,
  BackupService,
  UsbSyncService,
} from "../../src/backup/index.js";

const originalEnv = { ...process.env };

beforeEach(() => {
  resetBackupSubsystem();
});

afterEach(() => {
  process.env = { ...originalEnv };
  resetBackupSubsystem();
  vi.restoreAllMocks();
});

describe("isBackupEnabled", () => {
  it("is true by default (BACKUP_ENABLED unset)", () => {
    delete process.env.BACKUP_ENABLED;
    expect(isBackupEnabled()).toBe(true);
  });

  it("is false only when BACKUP_ENABLED is the literal string 'false'", () => {
    process.env.BACKUP_ENABLED = "false";
    expect(isBackupEnabled()).toBe(false);
    process.env.BACKUP_ENABLED = "no"; // any other value is still "on"
    expect(isBackupEnabled()).toBe(true);
  });
});

describe("backupBeforeRiskyAction", () => {
  it("does nothing when backups are disabled", async () => {
    process.env.BACKUP_ENABLED = "false";
    const fakeService = { runBackupOnce: vi.fn() } as unknown as BackupService;
    setBackupService(fakeService);

    await backupBeforeRiskyAction("void_tab");

    expect(fakeService.runBackupOnce).not.toHaveBeenCalled();
  });

  it("runs an immediate backup when enabled", async () => {
    process.env.BACKUP_ENABLED = "true";
    const fakeService = { runBackupOnce: vi.fn().mockResolvedValue({}) } as unknown as BackupService;
    setBackupService(fakeService);

    await backupBeforeRiskyAction("void_tab");

    expect(fakeService.runBackupOnce).toHaveBeenCalledTimes(1);
  });

  it("logs and swallows a failed pre-action backup rather than blocking the caller", async () => {
    process.env.BACKUP_ENABLED = "true";
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fakeService = { runBackupOnce: vi.fn().mockRejectedValue(new Error("disk full")) } as unknown as BackupService;
    setBackupService(fakeService);

    await expect(backupBeforeRiskyAction("db_restore")).resolves.toBeUndefined();

    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("db_restore"), expect.any(Error));
  });
});

describe("startBackupSubsystem", () => {
  it("returns null and starts nothing when backups are disabled", () => {
    process.env.BACKUP_ENABLED = "false";
    const fakeService = { start: vi.fn() } as unknown as BackupService;
    setBackupService(fakeService);

    const result = startBackupSubsystem();

    expect(result).toBeNull();
    expect(fakeService.start).not.toHaveBeenCalled();
  });

  it("starts hourly backups but skips USB sync when no encryption key is configured", () => {
    process.env.BACKUP_ENABLED = "true";
    delete process.env.BACKUP_ENCRYPTION_KEY;
    const fakeBackup = { start: vi.fn(), stop: vi.fn() } as unknown as BackupService;
    const fakeUsbSync = { start: vi.fn(), stop: vi.fn() } as unknown as UsbSyncService;
    setBackupService(fakeBackup);
    setUsbSyncService(fakeUsbSync);
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = startBackupSubsystem();

    expect(fakeBackup.start).toHaveBeenCalledTimes(1);
    expect(fakeUsbSync.start).not.toHaveBeenCalled();
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining("USB sync disabled"));

    result?.stop();
    expect(fakeBackup.stop).toHaveBeenCalledTimes(1);
    expect(fakeUsbSync.stop).not.toHaveBeenCalled();
  });

  it("starts both hourly backups and USB sync when an encryption key is configured", () => {
    process.env.BACKUP_ENABLED = "true";
    process.env.BACKUP_ENCRYPTION_KEY = "dGVzdC1rZXktbm90LXJlYWw="; // not a real key, never decrypted here
    const fakeBackup = { start: vi.fn(), stop: vi.fn() } as unknown as BackupService;
    const fakeUsbSync = { start: vi.fn(), stop: vi.fn() } as unknown as UsbSyncService;
    setBackupService(fakeBackup);
    setUsbSyncService(fakeUsbSync);

    const result = startBackupSubsystem();

    expect(fakeBackup.start).toHaveBeenCalledTimes(1);
    expect(fakeUsbSync.start).toHaveBeenCalledTimes(1);

    result?.stop();
    expect(fakeBackup.stop).toHaveBeenCalledTimes(1);
    expect(fakeUsbSync.stop).toHaveBeenCalledTimes(1);
  });
});
