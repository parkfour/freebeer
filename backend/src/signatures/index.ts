// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SignatureRetentionService } from "./SignatureRetentionService.js";
import { prisma } from "../lib/prisma.js";

export { SignatureRetentionService } from "./SignatureRetentionService.js";

let signatureRetentionService: SignatureRetentionService | null = null;

export function getSignatureRetentionService(): SignatureRetentionService {
  if (!signatureRetentionService) {
    signatureRetentionService = new SignatureRetentionService({
      prisma,
      intervalMs: process.env.SIGNATURE_RETENTION_INTERVAL_MS ? Number(process.env.SIGNATURE_RETENTION_INTERVAL_MS) : undefined,
    });
  }
  return signatureRetentionService;
}

/** Test hook: clear the cached singleton so the next getter rebuilds. */
export function resetSignatureRetentionSubsystem(): void {
  signatureRetentionService = null;
}

/**
 * Boots the daily signature-purge sweep. Unlike backups, this has no
 * external binary dependency (a plain DB delete) so it's unconditional
 * — no env-gate needed. Supplementary all the same: a problem here must
 * never block or crash core POS startup.
 */
export function startSignatureRetentionSubsystem(): { stop: () => void } {
  const service = getSignatureRetentionService();
  service.start();
  console.log("[signatures] Signature retention purge scheduled.");
  return { stop: () => service.stop() };
}
