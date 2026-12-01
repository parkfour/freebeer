// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { config } from "dotenv";

config({ quiet: true });
import { buildServer } from "./createServer.js";
import { startMqttSubsystem } from "./mqtt/index.js";
import { startBackupSubsystem } from "./backup/index.js";
import { startStaffSubsystem } from "./staff/index.js";
import { startSignatureRetentionSubsystem } from "./signatures/index.js";
import { startPrinterRetrySubsystem } from "./printing/index.js";
import { loadPaymentSettings } from "./services/paymentSettingsService.js";
import { loadVenueSettings } from "./services/venueSettingsService.js";

const PORT = Number(process.env.PORT ?? 4000);

// The owner's Manager Settings (card processor, receipt printer, brewery
// name) must be in place before the first sale. If the database isn't
// reachable yet the .env.prod values apply, as on an install that never
// saved any.
await Promise.all([loadPaymentSettings(), loadVenueSettings()]).catch((err) => {
  console.warn("[settings] Couldn't load saved settings; using .env.prod values for now:", err);
});

const { httpServer } = buildServer();

httpServer.listen(PORT, () => {
  console.log(`freebeer backend listening on port ${PORT}`);
});

// Scale telemetry is supplementary — never block API/POS startup on it.
startMqttSubsystem().catch((err) => {
  console.warn("[mqtt] Failed to start scale telemetry subsystem; continuing without it:", err);
});

// Same for backups — never block API/POS startup on it.
try {
  startBackupSubsystem();
} catch (err) {
  console.warn("[backup] Failed to start backup subsystem; continuing without it:", err);
}

// Same for the staff-privilege subsystem — routine sales work fine even
// if this fails; only privileged actions (void, refund, admin, restore)
// would be unavailable.
startStaffSubsystem().catch((err) => {
  console.warn("[staff] Failed to start staff-privilege subsystem; continuing without it:", err);
});

// Same for the signature-retention purge — checkout still works fine
// if this fails, old signatures just linger past their retention window.
try {
  startSignatureRetentionSubsystem();
} catch (err) {
  console.warn("[signatures] Failed to start signature retention subsystem; continuing without it:", err);
}

// Same for the print-queue retry sweep — a sale is never blocked on the
// printer either way; this just flushes a receipt that failed to print
// once the printer's reachable again, instead of it sitting forever.
try {
  startPrinterRetrySubsystem();
} catch (err) {
  console.warn("[printing] Failed to start print-queue retry subsystem; continuing without it:", err);
}
