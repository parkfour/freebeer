// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterAll } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { realListVolumes } from "../../src/backup/usbVolumes.js";

// Uses real mount points the OS already has, rather than fakes, because
// the bug this guards against was in how real directory trees are read:
// udisks2 mounts a stick at /media/<user>/<label>, two levels down, and
// /media/<user> itself is a plain folder on the host's own disk.
describe.runIf(process.platform === "linux")("realListVolumes", () => {
  let scratch: string;
  afterAll(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  });

  it("treats plain folders as not-a-drive, so a backup is never written to the host's own disk", async () => {
    scratch = await mkdtemp(path.join(tmpdir(), "usb-volumes-"));
    await mkdir(path.join(scratch, "paul", "NOT_A_STICK"), { recursive: true });
    expect(await realListVolumes([scratch])).toEqual([]);
  });

  it("finds a mount point directly under a mount root (e.g. /mnt/usb)", async () => {
    const volumes = await realListVolumes(["/"]);
    expect(volumes).toContain("/proc");
    expect(volumes).not.toContain("/etc");
  });

  it("finds a mount point two levels down (the udisks2 /media/<user>/<label> layout)", async () => {
    const volumes = await realListVolumes(["/sys"]);
    expect(volumes).toContain("/sys/fs/cgroup");
    expect(volumes).not.toContain("/sys/fs");
  });

  it("skips a mount root that doesn't exist on this host", async () => {
    expect(await realListVolumes(["/definitely/not/here"])).toEqual([]);
  });
});
