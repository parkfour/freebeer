// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  BackupService,
  InvalidBackupFilenameError,
  BackupFileNotFoundError,
  type DumpRunner,
  type RestoreRunner,
} from "../../src/backup/BackupService.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "freebeer-backup-svc-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A fake DumpRunner that just writes fixed bytes to outputPath — good enough to exercise BackupService's own logic (filenames, dir creation, listing, encryption trigger) without needing a real pg_dump binary. */
function fakeDumpRunner(content = "fake dump content"): { runDump: DumpRunner; calls: { databaseUrl: string; outputPath: string }[] } {
  const calls: { databaseUrl: string; outputPath: string }[] = [];
  const runDump: DumpRunner = async (params) => {
    calls.push(params);
    await writeFile(params.outputPath, content);
  };
  return { runDump, calls };
}

function fakeRestoreRunner(): { runRestore: RestoreRunner; calls: { databaseUrl: string; inputPath: string }[] } {
  const calls: { databaseUrl: string; inputPath: string }[] = [];
  const runRestore: RestoreRunner = async (params) => {
    calls.push(params);
  };
  return { runRestore, calls };
}

describe("BackupService.runBackupOnce", () => {
  it("creates the backup directory if missing, and writes a timestamped .dump file via the injected runner", async () => {
    const backupDir = path.join(dir, "nested", "backups");
    const { runDump, calls } = fakeDumpRunner();
    const { runRestore } = fakeRestoreRunner();
    const now = new Date("2026-08-31T02:15:00.123Z");

    const service = new BackupService({ backupDir, databaseUrl: "postgresql://x", runDump, runRestore, now: () => now });
    const info = await service.runBackupOnce();

    expect(info.filename).toBe("pos-backup-2026-08-31T02-15-00-123Z.dump");
    expect(calls).toHaveLength(1);
    expect(calls[0].databaseUrl).toBe("postgresql://x");
    expect(await readFile(info.path, "utf-8")).toBe("fake dump content");
    expect(info.sizeBytes).toBeGreaterThan(0);
  });

  it("also writes an encrypted .dump.enc sibling when an encryption key is configured", async () => {
    const { runDump } = fakeDumpRunner();
    const { runRestore } = fakeRestoreRunner();
    const key = randomBytes(32).toString("base64");

    const service = new BackupService({ backupDir: dir, databaseUrl: "postgresql://x", runDump, runRestore, encryptionKey: key });
    const info = await service.runBackupOnce();

    const encExists = await readFile(`${info.path}.enc`).then(() => true).catch(() => false);
    expect(encExists).toBe(true);
  });

  it("does NOT write a .dump.enc sibling when no encryption key is configured", async () => {
    const { runDump } = fakeDumpRunner();
    const { runRestore } = fakeRestoreRunner();

    const service = new BackupService({ backupDir: dir, databaseUrl: "postgresql://x", runDump, runRestore });
    const info = await service.runBackupOnce();

    const encExists = await readFile(`${info.path}.enc`).then(() => true).catch(() => false);
    expect(encExists).toBe(false);
  });
});

describe("BackupService.listBackups", () => {
  it("returns an empty array when the backup directory doesn't exist yet", async () => {
    const { runDump } = fakeDumpRunner();
    const { runRestore } = fakeRestoreRunner();
    const service = new BackupService({ backupDir: path.join(dir, "never-created"), databaseUrl: "x", runDump, runRestore });

    expect(await service.listBackups()).toEqual([]);
  });

  it("lists only well-formed backup filenames, newest first, ignoring unrelated files", async () => {
    const { runDump } = fakeDumpRunner();
    const { runRestore } = fakeRestoreRunner();
    let tick = 0;
    const service = new BackupService({
      backupDir: dir,
      databaseUrl: "x",
      runDump,
      runRestore,
      now: () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0)),
    });

    const first = await service.runBackupOnce();
    const second = await service.runBackupOnce();
    await writeFile(path.join(dir, "not-a-backup.txt"), "irrelevant");
    await writeFile(path.join(dir, "pos-backup-garbage.dump"), "irrelevant"); // doesn't match the strict pattern

    const listed = await service.listBackups();
    expect(listed.map((b) => b.filename)).toEqual([second.filename, first.filename]);
  });
});

describe("BackupService.restoreFromFile", () => {
  it("restores via the injected runner when the filename matches an existing backup", async () => {
    const { runDump } = fakeDumpRunner();
    const { runRestore, calls } = fakeRestoreRunner();
    const service = new BackupService({ backupDir: dir, databaseUrl: "postgresql://real-db", runDump, runRestore });
    const info = await service.runBackupOnce();

    await service.restoreFromFile(info.filename);

    expect(calls).toHaveLength(1);
    expect(calls[0].databaseUrl).toBe("postgresql://real-db");
    expect(calls[0].inputPath).toBe(info.path);
  });

  it("rejects a path-traversal filename before ever touching the filesystem, without calling the runner", async () => {
    const { runDump } = fakeDumpRunner();
    const { runRestore, calls } = fakeRestoreRunner();
    const service = new BackupService({ backupDir: dir, databaseUrl: "x", runDump, runRestore });

    for (const malicious of ["../../etc/passwd", "/etc/passwd", "..%2f..%2fetc%2fpasswd", "pos-backup-x.dump/../../secret"]) {
      await expect(service.restoreFromFile(malicious)).rejects.toThrow(InvalidBackupFilenameError);
    }
    expect(calls).toHaveLength(0);
  });

  it("rejects a well-formed-looking filename that doesn't actually exist", async () => {
    const { runDump } = fakeDumpRunner();
    const { runRestore, calls } = fakeRestoreRunner();
    const service = new BackupService({ backupDir: dir, databaseUrl: "x", runDump, runRestore });

    await expect(service.restoreFromFile("pos-backup-2020-01-01T00-00-00-000Z.dump")).rejects.toThrow(
      BackupFileNotFoundError
    );
    expect(calls).toHaveLength(0);
  });
});

describe("BackupService.start/stop", () => {
  // Real short intervals + real waits, deliberately not fake timers:
  // runBackupOnce() does several sequential real fs/promises calls
  // (mkdir, writeFile via the injected runner, stat), and fake-timer
  // advancement doesn't reliably flush a chain of real async I/O like
  // that within a single virtual tick — it's a well-known rough edge of
  // mixing fake timers with real I/O, not worth fighting for a test this
  // simple.
  it("runs a backup on the configured interval, and stop() halts further runs", async () => {
    const { runDump, calls } = fakeDumpRunner();
    const { runRestore } = fakeRestoreRunner();
    const service = new BackupService({ backupDir: dir, databaseUrl: "x", runDump, runRestore, intervalMs: 20 });

    service.start();
    expect(calls).toHaveLength(0); // no immediate run on start()

    await new Promise((r) => setTimeout(r, 55)); // ~2-3 ticks at 20ms
    service.stop();
    const countAtStop = calls.length;
    expect(countAtStop).toBeGreaterThanOrEqual(2);

    await new Promise((r) => setTimeout(r, 60)); // long enough for 2-3 more ticks, if any ran
    expect(calls).toHaveLength(countAtStop); // no further runs after stop()
  });

  it("calling start() twice does not schedule a second interval", async () => {
    const { runDump, calls } = fakeDumpRunner();
    const { runRestore } = fakeRestoreRunner();
    const service = new BackupService({ backupDir: dir, databaseUrl: "x", runDump, runRestore, intervalMs: 30 });

    service.start();
    service.start();
    // Was 35ms against a 30ms interval, expecting exactly 1 tick — a
    // wafer-thin margin where any scheduling jitter on a loaded/slow
    // CI machine could mean the first tick hadn't even completed yet
    // (0 calls observed, not 1), which is exactly what broke CI. 200ms
    // comfortably covers several ticks (~6-7 at this interval) even
    // under real jitter, while a genuinely double-scheduled interval —
    // the bug this test actually guards against — would fire roughly
    // twice as often, so the upper bound still catches that.
    await new Promise((r) => setTimeout(r, 200));
    service.stop();

    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(calls.length).toBeLessThanOrEqual(9);
  });
});
