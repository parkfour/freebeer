// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi } from "vitest";
import { UsbSyncService, type ListVolumes, type SyncToVolume } from "../../src/backup/UsbSyncService.js";

function fakeVolumes(sequence: string[][]): ListVolumes {
  let call = 0;
  return async () => sequence[Math.min(call++, sequence.length - 1)];
}

describe("UsbSyncService.pollOnce", () => {
  it("does nothing on the very first poll — establishes the baseline, does not treat every already-mounted volume as 'newly inserted'", async () => {
    const syncToVolume = vi.fn<SyncToVolume>(async (_backup, volume) => `${volume}/freebeer-backups/x.dump.enc`);
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes: fakeVolumes([["/media/existing-drive"]]),
      getLatestEncryptedBackupPath: async () => "/var/backups/pos/pos-backup-x.dump.enc",
      syncToVolume,
    });

    const written = await service.pollOnce();

    expect(written).toEqual([]);
    expect(syncToVolume).not.toHaveBeenCalled();
  });

  it("mirrors the latest encrypted backup to a volume that appears after the baseline", async () => {
    const syncToVolume = vi.fn<SyncToVolume>(async (_backup, volume) => `${volume}/freebeer-backups/x.dump.enc`);
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes: fakeVolumes([[], ["/media/newly-inserted"]]),
      getLatestEncryptedBackupPath: async () => "/var/backups/pos/pos-backup-x.dump.enc",
      syncToVolume,
    });

    await service.pollOnce(); // baseline: empty
    const written = await service.pollOnce(); // "newly-inserted" appears

    expect(syncToVolume).toHaveBeenCalledOnce();
    expect(syncToVolume).toHaveBeenCalledWith("/var/backups/pos/pos-backup-x.dump.enc", "/media/newly-inserted");
    expect(written).toEqual(["/media/newly-inserted/freebeer-backups/x.dump.enc"]);
  });

  it("does not re-sync to a volume that was already present on a previous poll", async () => {
    const syncToVolume = vi.fn<SyncToVolume>(async (_backup, volume) => `${volume}/freebeer-backups/x.dump.enc`);
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes: fakeVolumes([["/media/drive"], ["/media/drive"], ["/media/drive"]]),
      getLatestEncryptedBackupPath: async () => "/var/backups/pos/pos-backup-x.dump.enc",
      syncToVolume,
    });

    await service.pollOnce();
    await service.pollOnce();
    await service.pollOnce();

    expect(syncToVolume).not.toHaveBeenCalled();
  });

  it("syncs to each newly-inserted volume when several appear at once", async () => {
    const syncToVolume = vi.fn<SyncToVolume>(async (_backup, volume) => `${volume}/freebeer-backups/x.dump.enc`);
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes: fakeVolumes([[], ["/media/a", "/media/b"]]),
      getLatestEncryptedBackupPath: async () => "/var/backups/pos/pos-backup-x.dump.enc",
      syncToVolume,
    });

    await service.pollOnce();
    const written = await service.pollOnce();

    expect(syncToVolume).toHaveBeenCalledTimes(2);
    expect(written).toHaveLength(2);
  });

  it("does nothing when a volume newly appears but no encrypted backup exists yet", async () => {
    const syncToVolume = vi.fn<SyncToVolume>(async () => "");
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes: fakeVolumes([[], ["/media/newly-inserted"]]),
      getLatestEncryptedBackupPath: async () => null,
      syncToVolume,
    });

    await service.pollOnce();
    const written = await service.pollOnce();

    expect(written).toEqual([]);
    expect(syncToVolume).not.toHaveBeenCalled();
  });

  it("keeps going to the next volume when syncing to one of several fails", async () => {
    const syncToVolume = vi.fn<SyncToVolume>(async (_backup, volume) => {
      if (volume === "/media/broken") throw new Error("disk full");
      return `${volume}/freebeer-backups/x.dump.enc`;
    });
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes: fakeVolumes([[], ["/media/broken", "/media/fine"]]),
      getLatestEncryptedBackupPath: async () => "/var/backups/pos/pos-backup-x.dump.enc",
      syncToVolume,
    });

    await service.pollOnce();
    const written = await service.pollOnce();

    expect(syncToVolume).toHaveBeenCalledTimes(2);
    expect(written).toEqual(["/media/fine/freebeer-backups/x.dump.enc"]);
  });

  it("treats a volume that reappears after being removed as newly-inserted again", async () => {
    const syncToVolume = vi.fn<SyncToVolume>(async (_backup, volume) => `${volume}/freebeer-backups/x.dump.enc`);
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes: fakeVolumes([["/media/drive"], [], ["/media/drive"]]), // inserted, removed, reinserted
      getLatestEncryptedBackupPath: async () => "/var/backups/pos/pos-backup-x.dump.enc",
      syncToVolume,
    });

    await service.pollOnce(); // baseline: present
    await service.pollOnce(); // removed
    await service.pollOnce(); // reinserted -> synced again

    expect(syncToVolume).toHaveBeenCalledOnce();
  });
});

describe("UsbSyncService.start/stop", () => {
  it("polls on the configured interval, and stop() halts further polls", async () => {
    let pollCount = 0;
    const listVolumes: ListVolumes = async () => {
      pollCount++;
      return [];
    };
    const service = new UsbSyncService({
      mountRoots: ["/media"],
      listVolumes,
      getLatestEncryptedBackupPath: async () => null,
      syncToVolume: async () => "",
      pollIntervalMs: 20,
    });

    service.start();
    await new Promise((r) => setTimeout(r, 55));
    service.stop();
    const countAtStop = pollCount;
    expect(countAtStop).toBeGreaterThanOrEqual(2);

    await new Promise((r) => setTimeout(r, 60));
    expect(pollCount).toBe(countAtStop);
  });
});
