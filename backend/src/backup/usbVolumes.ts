// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { readdir, mkdir, copyFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ListVolumes, SyncToVolume } from "./UsbSyncService.js";

/**
 * Lists the mounted drives under each configured mount root: a directory
 * counts only if it is a real mount point (a different device from its
 * parent), found one or two levels down. Two levels covers udisks2's
 * /media/<user>/<label> layout; requiring a mount point means a plain
 * folder like /media/<user> on the host's own disk is never mistaken for
 * a drive. A root that doesn't exist on this host is skipped, not an error.
 */
export const realListVolumes: ListVolumes = async (mountRoots) => {
  const volumes: string[] = [];
  for (const root of mountRoots) {
    const rootDev = await deviceOf(root);
    if (rootDev === null) continue; // this mount root doesn't exist on this host
    for (const child of await subdirectories(root)) {
      const childDev = await deviceOf(child);
      if (childDev === null) continue;
      if (childDev !== rootDev) {
        volumes.push(child);
        continue;
      }
      for (const grandchild of await subdirectories(child)) {
        const dev = await deviceOf(grandchild);
        if (dev !== null && dev !== childDev) volumes.push(grandchild);
      }
    }
  }
  return volumes;
};

async function deviceOf(dir: string): Promise<number | null> {
  try {
    return (await stat(dir)).dev;
  } catch {
    return null;
  }
}

async function subdirectories(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
  } catch {
    return []; // unreadable (e.g. another user's /media/<user>): nothing to sync to there
  }
}

/** Copies an encrypted backup into a `freebeer-backups/` folder on the target volume. */
export const realSyncToVolume: SyncToVolume = async (backupPath, volumeRoot) => {
  const destDir = path.join(volumeRoot, "freebeer-backups");
  await mkdir(destDir, { recursive: true });
  const dest = path.join(destDir, path.basename(backupPath));
  await copyFile(backupPath, dest);
  return dest;
};
