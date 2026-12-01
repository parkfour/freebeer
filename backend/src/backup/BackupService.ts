// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { encryptFile } from "./backupEncryption.js";

export type DumpRunner = (params: { databaseUrl: string; outputPath: string }) => Promise<void>;
export type RestoreRunner = (params: { databaseUrl: string; inputPath: string }) => Promise<void>;

export interface BackupInfo {
  filename: string;
  path: string;
  sizeBytes: number;
  createdAt: Date;
}

/** A restore filename that isn't a bare, well-formed backup filename — e.g. a path-traversal attempt ("../../etc/passwd") or anything not produced by this service. Rejected before it's ever joined onto a filesystem path. */
export class InvalidBackupFilenameError extends Error {
  constructor(filename: string) {
    super(`"${filename}" is not a valid backup filename.`);
    this.name = "InvalidBackupFilenameError";
  }
}

export class BackupFileNotFoundError extends Error {
  constructor(filename: string) {
    super(`Backup file "${filename}" was not found.`);
    this.name = "BackupFileNotFoundError";
  }
}

const FILENAME_PATTERN = /^pos-backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.dump$/;
const FILENAME_TIMESTAMP_CAPTURE = /^pos-backup-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.dump$/;

function formatTimestamp(date: Date): string {
  // "2026-08-31T02-15-00-000Z" — filesystem-safe (no ":" ), still sorts
  // lexicographically the same as the ISO string it's derived from.
  return date.toISOString().replace(/:/g, "-").replace(".", "-");
}

// The filename's own embedded timestamp is the source of truth for a
// backup's creation time — not the file's on-disk mtime, which reflects
// when it was last written to *this* disk (irrelevant/misleading after a
// restore or a copy) and can have coarser resolution than the
// millisecond timestamps two backups taken in quick succession need to
// sort correctly by.
function parseFilenameTimestamp(filename: string): Date {
  const match = FILENAME_TIMESTAMP_CAPTURE.exec(filename);
  if (!match) throw new InvalidBackupFilenameError(filename);
  const [, datePart, hh, mm, ss, ms] = match;
  return new Date(`${datePart}T${hh}:${mm}:${ss}.${ms}Z`);
}

export interface BackupServiceConfig {
  /** Directory backups are written to. Created on first use if missing. */
  backupDir: string;
  databaseUrl: string;
  /** Base64-encoded 32-byte AES-256-GCM key. If unset, plaintext-local backups still work, but no `.dump.enc` sibling is produced (see runBackupOnce) — USB sync has nothing to mirror until this is configured. */
  encryptionKey?: string;
  runDump: DumpRunner;
  runRestore: RestoreRunner;
  /** Injectable clock, for deterministic tests. */
  now?: () => Date;
  intervalMs?: number;
}

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Hourly local Postgres backups (Phase 4, Milestone 1). Each run produces
 * a plaintext `pg_dump --format=custom` file in `backupDir`, plus — only
 * when BACKUP_ENCRYPTION_KEY is configured — an AES-256-GCM-encrypted
 * sibling (`.dump.enc`) that's what USB sync actually mirrors to
 * removable media; the plaintext dump never leaves local disk.
 *
 * The scheduled hourly run never throws out of `start()`'s interval
 * callback — a failed backup is logged and retried next hour, matching
 * this codebase's established pattern for supplementary subsystems
 * (compare `mqtt/index.ts`'s startMqttSubsystem) that must never block or
 * crash the core POS.
 */
export class BackupService {
  private timer: NodeJS.Timeout | null = null;

  constructor(private config: BackupServiceConfig) {}

  private now(): Date {
    return this.config.now?.() ?? new Date();
  }

  /** Runs one backup immediately (used by both the hourly schedule and a manual trigger). Returns info about the plaintext local backup that was created. */
  async runBackupOnce(): Promise<BackupInfo> {
    await mkdir(this.config.backupDir, { recursive: true });

    const createdAt = this.now();
    const filename = `pos-backup-${formatTimestamp(createdAt)}.dump`;
    const outputPath = path.join(this.config.backupDir, filename);

    await this.config.runDump({ databaseUrl: this.config.databaseUrl, outputPath });

    if (this.config.encryptionKey) {
      await encryptFile(outputPath, `${outputPath}.enc`, this.config.encryptionKey);
    }

    const stats = await stat(outputPath);
    return { filename, path: outputPath, sizeBytes: stats.size, createdAt };
  }

  /** Local plaintext backups, newest first. */
  async listBackups(): Promise<BackupInfo[]> {
    let entries: string[];
    try {
      entries = await readdir(this.config.backupDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }

    const backups = await Promise.all(
      entries
        .filter((name) => FILENAME_PATTERN.test(name))
        .map(async (filename) => {
          const filePath = path.join(this.config.backupDir, filename);
          const stats = await stat(filePath);
          return { filename, path: filePath, sizeBytes: stats.size, createdAt: parseFilenameTimestamp(filename) };
        })
    );
    return backups.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /** The most recently created encrypted (`.dump.enc`) backup, or null if none exist — what USB sync mirrors. */
  async latestEncryptedBackupPath(): Promise<string | null> {
    const backups = await this.listBackups();
    for (const backup of backups) {
      const encPath = `${backup.path}.enc`;
      try {
        await stat(encPath);
        return encPath;
      } catch {
        continue; // this particular backup predates BACKUP_ENCRYPTION_KEY being configured
      }
    }
    return null;
  }

  /**
   * Restores the database from a named LOCAL backup file. `filename`
   * must exactly match a filename this service itself could have
   * produced (validated against FILENAME_PATTERN before ever being
   * joined onto a filesystem path) — this is what makes a path-traversal
   * filename like "../../etc/passwd" or an absolute path rejected
   * outright rather than resolved against backupDir.
   */
  async restoreFromFile(filename: string): Promise<void> {
    if (!FILENAME_PATTERN.test(filename)) {
      throw new InvalidBackupFilenameError(filename);
    }
    const filePath = path.join(this.config.backupDir, filename);
    try {
      await stat(filePath);
    } catch {
      throw new BackupFileNotFoundError(filename);
    }
    await this.config.runRestore({ databaseUrl: this.config.databaseUrl, inputPath: filePath });
  }

  /** Starts the hourly schedule. A no-op if already started. */
  start(): void {
    if (this.timer) return;
    const intervalMs = this.config.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      this.runBackupOnce().catch((err) => {
        console.error("[BackupService] Scheduled backup failed:", err);
      });
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
