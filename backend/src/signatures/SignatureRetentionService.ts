// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { prisma as appPrisma } from "../lib/prisma.js";
import { getVenueFeatureFlags } from "../services/venueFeatureFlagsService.js";

export interface SignatureRetentionServiceConfig {
  prisma: typeof appPrisma;
  /** Injectable clock, for deterministic tests. */
  now?: () => Date;
  intervalMs?: number;
}

const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000; // 1 day — retention is measured in days, not hours

/**
 * Purges captured checkout-kiosk signatures (Signature rows) once
 * they're older than the venue's current
 * VenueFeatureFlags.signatureRetentionDays. Modeled directly on
 * BackupService (backend/src/backup/BackupService.ts): injected
 * dependencies for testability, start()/stop() wrapping a plain
 * setInterval, a scheduled run that never throws out of the interval
 * callback — same "must never block or crash the core POS" reasoning
 * as every other supplementary subsystem here.
 *
 * Reads signatureRetentionDays fresh on every run (not cached at
 * construction) so an owner's setting change takes effect on the next
 * scheduled sweep without a restart.
 */
export class SignatureRetentionService {
  private timer: NodeJS.Timeout | null = null;

  constructor(private config: SignatureRetentionServiceConfig) {}

  private now(): Date {
    return this.config.now?.() ?? new Date();
  }

  /** Deletes every Signature row older than the venue's current retention window. Returns the number deleted. */
  async purgeExpired(): Promise<number> {
    const { signatureRetentionDays } = await getVenueFeatureFlags();
    const cutoff = new Date(this.now().getTime() - signatureRetentionDays * 24 * 60 * 60 * 1000);
    const { count } = await this.config.prisma.signature.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return count;
  }

  /** Starts the daily sweep. A no-op if already started. */
  start(): void {
    if (this.timer) return;
    const intervalMs = this.config.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      this.purgeExpired().catch((err) => {
        console.error("[SignatureRetentionService] Scheduled purge failed:", err);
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
