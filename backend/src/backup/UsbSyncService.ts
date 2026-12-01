// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

export type ListVolumes = (mountRoots: string[]) => Promise<string[]>;
export type SyncToVolume = (backupPath: string, volumeRoot: string) => Promise<string>;
export type GetLatestEncryptedBackupPath = () => Promise<string | null>;

export interface UsbSyncServiceConfig {
  /** Parent directories to watch for newly-appeared subdirectories (each one treated as a mounted volume) — e.g. ["/media", "/mnt"] on Linux. */
  mountRoots: string[];
  listVolumes: ListVolumes;
  getLatestEncryptedBackupPath: GetLatestEncryptedBackupPath;
  syncToVolume: SyncToVolume;
  pollIntervalMs?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 10_000;

/**
 * Detects a newly-inserted USB drive (Phase 4, Milestone 1) by polling
 * configured mount-root directories for subdirectories it hasn't seen
 * before, and mirrors the latest *encrypted* backup onto it. There is no
 * portable, dependency-free way to get real OS-level USB hotplug events
 * (udev/dbus on Linux) that also runs happily in a container and is
 * unit-testable without root — polling a couple of well-known mount
 * roots is the pragmatic tradeoff, same spirit as this codebase's
 * MQTT/printer connectors being swappable rather than hard-wired to one
 * transport.
 *
 * Deliberately only ever copies the `.dump.enc` file (never the
 * plaintext local backup) — a lost or stolen USB drive should never
 * contain a directly-readable copy of the database.
 */
export class UsbSyncService {
  private seenVolumes = new Set<string>();
  private baselineEstablished = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(private config: UsbSyncServiceConfig) {}

  /**
   * Checks for newly-appeared volumes and mirrors the latest encrypted
   * backup to each. Returns the destination paths it wrote (empty if
   * nothing new, or no encrypted backup exists yet).
   *
   * The very first call establishes the baseline of already-mounted
   * volumes and never syncs anything — a USB drive that happened to
   * already be plugged in when this service started isn't a "new
   * insertion," and syncing to it unconditionally on every boot would be
   * surprising (and, for a drive not actually meant as a live backup
   * target right now, unwanted). Only a volume that appears on a
   * *subsequent* poll counts as newly inserted.
   */
  async pollOnce(): Promise<string[]> {
    const current = await this.config.listVolumes(this.config.mountRoots);
    const currentSet = new Set(current);

    if (!this.baselineEstablished) {
      this.seenVolumes = currentSet;
      this.baselineEstablished = true;
      return [];
    }

    const newlyInserted = current.filter((v) => !this.seenVolumes.has(v));
    this.seenVolumes = currentSet;

    if (newlyInserted.length === 0) return [];

    const latestBackup = await this.config.getLatestEncryptedBackupPath();
    if (!latestBackup) return [];

    const written: string[] = [];
    for (const volume of newlyInserted) {
      try {
        written.push(await this.config.syncToVolume(latestBackup, volume));
      } catch (err) {
        console.error(`[UsbSyncService] Failed to mirror backup to ${volume}:`, err);
      }
    }
    return written;
  }

  start(): void {
    if (this.timer) return;
    const intervalMs = this.config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.timer = setInterval(() => {
      this.pollOnce().catch((err) => {
        console.error("[UsbSyncService] Poll failed:", err);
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
