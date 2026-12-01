#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 ParkFour, LLC
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Manual, one-off verification of USB backup sync (backend/src/backup/
# UsbSyncService.ts) against a REAL mounted filesystem, using a loop
# device to stand in for a physical USB stick when one isn't on hand.
# Simulates the one thing UsbSyncService.test.ts's fakes can't: does the
# real realListVolumes/realSyncToVolume (usbVolumes.ts) code genuinely
# detect a newly-mounted volume and copy an encrypted backup onto it.
#
# Does NOT (and cannot, without the real target hardware) prove that a
# given taproom server's own automount tool places a real USB stick's
# mount point under USB_MOUNT_ROOTS — see ARCHITECTURE.md's "USB
# automount paths vary by host" Known Gap for that still-open half.
#
# Requires passwordless sudo (loop device + mount are root-only
# operations) and a reachable Postgres matching backend/.env's
# DATABASE_URL — this runs a REAL pg_dump against it (read-only).
set -euo pipefail

# pg_dump must match the server's major version (see this repo's own
# ~/.bashrc PATH pin, added 2026-09-07) — set explicitly here too since
# a non-interactive shell may not source ~/.bashrc.
export PATH="/usr/lib/postgresql/16/bin:/usr/sbin:/sbin:$PATH"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if ! sudo -n true 2>/dev/null; then
  echo "This script needs passwordless sudo (loop device + mount are root-only). Aborting." >&2
  exit 1
fi

DATABASE_URL="$(grep -E '^DATABASE_URL=' backend/.env | head -1 | cut -d= -f2- | tr -d '"')"
if [ -z "$DATABASE_URL" ]; then
  echo "Could not read DATABASE_URL from backend/.env" >&2
  exit 1
fi

WORKDIR="$(mktemp -d /tmp/freebeer-usb-sync-verify.XXXXXX)"
BACKING_IMG="$WORKDIR/usb-stick.img"
MOUNT_ROOT="$WORKDIR/media"
MOUNT_POINT="$MOUNT_ROOT/usbsim"
BACKUP_DIR="$WORKDIR/backups"
ENCRYPTION_KEY="$(openssl rand -base64 32)"
LOOP_DEV=""

cleanup() {
  set +e
  if [ -n "$LOOP_DEV" ]; then
    if mountpoint -q "$MOUNT_POINT" 2>/dev/null; then
      echo "Cleaning up: unmounting $MOUNT_POINT"
      sudo umount "$MOUNT_POINT"
    fi
    echo "Cleaning up: detaching $LOOP_DEV"
    sudo losetup -d "$LOOP_DEV" 2>/dev/null
  fi
  rm -rf "$WORKDIR"
}
trap cleanup EXIT

mkdir -p "$MOUNT_ROOT" "$BACKUP_DIR"

echo "== Simulating a USB stick with a loop device =="
truncate -s 128M "$BACKING_IMG"
LOOP_DEV="$(sudo losetup -f --show "$BACKING_IMG")"
echo "Backing file: $BACKING_IMG -> $LOOP_DEV"
sudo mkfs.vfat -F 32 -n FREEBEERUSB "$LOOP_DEV" >/dev/null
echo "Formatted $LOOP_DEV as FAT32 (same filesystem type most real USB sticks ship with)."
# Deliberately NOT creating $MOUNT_POINT yet — a real automount tool
# creates the mountpoint directory AT insertion time, the same moment it
# mounts the drive. Pre-creating it here would make it visible to
# realListVolumes' readdir() during the baseline poll below, before the
# drive is actually "inserted", which defeats the newly-appeared-
# subdirectory detection entirely (a bug caught while first running this
# script, not a bug in UsbSyncService itself).

echo
echo "== Running the real verification (backend/src/backup code, real pg_dump, real mount) =="
npx tsx scripts/verify-usb-sync.ts "$MOUNT_ROOT" "$BACKUP_DIR" "$ENCRYPTION_KEY" "$DATABASE_URL" 5 &
VERIFIER_PID=$!

# Give the verifier time to run a real pg_dump + establish its baseline
# poll (empty, since $MOUNT_POINT doesn't exist yet) before we "insert"
# the simulated drive — mirrors a drive that's plugged in mid-service,
# not one already present at startup (UsbSyncService's own documented
# distinction).
sleep 3
echo
echo "== Inserting the simulated USB stick (mounting $LOOP_DEV at $MOUNT_POINT) =="
mkdir -p "$MOUNT_POINT"
sudo mount -t vfat -o "uid=$(id -u),gid=$(id -g)" "$LOOP_DEV" "$MOUNT_POINT"
echo "Mounted. Waiting for the verifier's next poll to detect it..."
echo

wait "$VERIFIER_PID"
RESULT=$?

echo
if [ "$RESULT" -eq 0 ]; then
  echo "Contents synced to the simulated USB stick:"
  find "$MOUNT_POINT/freebeer-backups" -type f -exec ls -la {} \;
else
  echo "Verification FAILED (exit $RESULT) — see output above."
fi
exit "$RESULT"
