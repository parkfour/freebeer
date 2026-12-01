// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import express from "express";
import { tapsRouter } from "./routes/taps.js";
import { tabsRouter } from "./routes/tabs.js";
import { itemsRouter } from "./routes/items.js";
import { guestRouter } from "./routes/guest.js";
import { orderRequestsRouter } from "./routes/orderRequests.js";
import { menuImportRouter } from "./routes/menuImport.js";
import { versionRouter } from "./routes/version.js";
import { adminSettingsRouter } from "./routes/adminSettings.js";
import { adminBackupRouter } from "./routes/adminBackup.js";
import { adminPrivilegesRouter } from "./routes/adminPrivileges.js";
import { adminTablesRouter } from "./routes/adminTables.js";
import { adminSeatsRouter } from "./routes/adminSeats.js";
import { seatsRouter } from "./routes/seats.js";
import { adminCashDrawerRouter } from "./routes/adminCashDrawer.js";
import { cashDrawerRouter } from "./routes/cashDrawer.js";
import { adminReportsRouter } from "./routes/adminReports.js";
import { tablesRouter } from "./routes/tables.js";
import { adminFeatureFlagsRouter } from "./routes/adminFeatureFlags.js";
import { adminPricingRulesRouter } from "./routes/adminPricingRules.js";
import { adminTaxCategoriesRouter } from "./routes/adminTaxCategories.js";
import { adminTaxesRouter } from "./routes/adminTaxes.js";
import { adminPaymentSettingsRouter } from "./routes/adminPaymentSettings.js";
import { adminVenueSettingsRouter } from "./routes/adminVenueSettings.js";
import { adminScalesRouter } from "./routes/adminScales.js";
import { scalesRouter } from "./routes/scales.js";
import { kitchenRouter } from "./routes/kitchen.js";
import { staffNetworkOnly } from "./middleware/staffNetworkOnly.js";
import { sameOriginWrites } from "./lib/sameOrigin.js";

export function createApp() {
  const app = express();
  // Exactly one hop of reverse proxy (nginx, in production — see
  // frontend/nginx.conf.template) between the client and this process:
  // trusts X-Forwarded-For only from that one immediate hop, so req.ip
  // reflects the real client for staffNetworkOnly below. In local dev
  // (no proxy in front), this has no effect — req.ip is just the
  // connecting socket's own address.
  app.set("trust proxy", 1);
  // No CORS: the app is always served same-origin with the API, and
  // cross-site writes are refused outright (see lib/sameOrigin.ts).
  app.use(sameOriginWrites);
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/version", versionRouter);
  // Staff devices don't log in for routine sales (see requirePrivilege),
  // so the network is the only thing keeping a guest phone from opening,
  // listing, or settling tabs here. Guests use /api/guest/* exclusively.
  app.use("/api/taps", staffNetworkOnly, tapsRouter);
  app.use("/api/tabs", staffNetworkOnly, tabsRouter);
  app.use("/api/items", staffNetworkOnly, itemsRouter);
  app.use("/api/guest", guestRouter);
  app.use("/api/order-requests", staffNetworkOnly, orderRequestsRouter);
  // Never guest-reachable (no guest-facing code calls this) — staffNetworkOnly
  // here is real defense in depth alongside the commit route's own
  // requirePrivilege(MANAGE_MENU_IMPORT) gate, same two-layer pattern as
  // adminPrivilegesRouter/adminTablesRouter above. The dry-run/preview mode
  // still needs no staff *credentials* (see menuImport.ts's own comment) —
  // this only restricts which network it's reachable from at all.
  app.use("/api/menu/import", staffNetworkOnly, menuImportRouter);
  // Not staffNetworkOnly at this mount level: adminSettingsRouter's GET
  // must stay reachable by every device, including guest phones — the
  // theme/layout ThemeProvider reads from here, and guest QR views are
  // meant to sync to the identical visual standard too (Phase 3.7). Only
  // its PATCH is gated, at the route level inside adminSettings.ts. This
  // was a real bug until it was found while designing the staff
  // privilege system: with the *default* broad ADMIN_ALLOWED_CIDRS this
  // happened to still work, but the moment an operator sets
  // STAFF_VLAN_CIDR to their actual, narrow Staff VLAN subnet (excluding
  // the Guest VLAN — the whole point), guest phones would have silently
  // stopped being able to read the current theme at all.
  app.use("/api/admin", adminSettingsRouter);
  // Same reasoning as adminSettingsRouter above: GET must stay open to
  // every device (a guest's own phone needs atTableOrderingEnabled) —
  // only the PATCH is gated, at the route level inside adminFeatureFlags.ts.
  app.use("/api/admin", adminFeatureFlagsRouter);
  app.use("/api/admin", staffNetworkOnly, adminBackupRouter);
  // Every route on adminPrivilegesRouter is itself gated by
  // requirePrivilege(MANAGE_PRIVILEGES) — staffNetworkOnly here is real
  // defense in depth for the most sensitive routes in the system, not the
  // only control.
  app.use("/api/admin", staffNetworkOnly, adminPrivilegesRouter);
  app.use("/api/admin", staffNetworkOnly, adminTablesRouter);
  app.use("/api/admin", staffNetworkOnly, adminSeatsRouter);
  app.use("/api/admin", staffNetworkOnly, adminCashDrawerRouter);
  // Routine till operations (open/close, drops, paid-ins, cash sales) —
  // restricted to the staff network like every other staff route, but
  // not requirePrivilege-gated here; the two loss-prevention-sensitive
  // event types (no-sale, paid-out) are gated at the route level inside
  // cashDrawer.ts itself, same split as adminSettingsRouter's GET vs PATCH.
  app.use("/api/cash-drawer", staffNetworkOnly, cashDrawerRouter);
  app.use("/api/admin", staffNetworkOnly, adminReportsRouter);
  // Writes on adminPricingRulesRouter are requirePrivilege-gated at the
  // route level; the list GET stays staffNetworkOnly only (a gated GET
  // is impossible from a browser — fetch() can't send a body on GET —
  // and viewing existing rules is routine staff visibility anyway).
  app.use("/api/admin", staffNetworkOnly, adminPricingRulesRouter);
  // Same GET/write split as adminPricingRulesRouter directly above.
  app.use("/api/admin", staffNetworkOnly, adminTaxCategoriesRouter);
  app.use("/api/admin", staffNetworkOnly, adminTaxesRouter);
  app.use("/api/admin", staffNetworkOnly, adminPaymentSettingsRouter);
  app.use("/api/admin", staffNetworkOnly, adminVenueSettingsRouter);
  app.use("/api/admin/scales", staffNetworkOnly, adminScalesRouter);
  app.use("/api/scales", staffNetworkOnly, scalesRouter);
  app.use("/api/tables", staffNetworkOnly, tablesRouter);
  app.use("/api/seats", staffNetworkOnly, seatsRouter);
  // Marking a ticket done is routine work, no requirePrivilege needed —
  // kitchenEnabled itself is checked at the route level inside kitchen.ts.
  app.use("/api/kitchen", staffNetworkOnly, kitchenRouter);

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
