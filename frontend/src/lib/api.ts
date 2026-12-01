// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  CashDrawerConfig,
  CashDrawerEvent,
  CashDrawerModelPreset,
  CashDrawerSession,
  CashReconciliationRow,
  GuestOrderRequest,
  Item,
  ItemSalesRow,
  KitchenTicket,
  KitchenTicketMode,
  TabOpenPolicy,
  LayoutPreset,
  PaymentTransaction,
  ItemVariant,
  PricingRule,
  PricingRuleWriteInput,
  PourSizeSetupInput,
  RestaurantTable,
  SalesSummaryRow,
  Seat,
  SystemSettings,
  Tab,
  Tap,
  TapWriteInput,
  PaymentSettings,
  PaymentSettingsInput,
  StaffAccount,
  StaffOverview,
  StaffRole,
  SquareSetup,
  StripeReader,
  VenueSettings,
  Tax,
  TaxCategory,
  TaxCategoryWriteInput,
  TaxWriteInput,
  ThemePreset,
  ToastImportCommitResult,
  ToastImportPreview,
  VenueFeatureFlags,
  ToastParsedItem,
  Scale,
  ScaleWifiConfig,
  ScaleWifiSummary,
} from "../types";
import type { StaffCredentials } from "../components/PrivilegedActionModal";

const BASE = "/api";

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error ?? `Request to ${path} failed with ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/** Every idempotency-keyed write (preauth, checkout, split-checkout, refund) needs a fresh key per attempt — the crypto API is available in every browser this app targets (fixed kiosk tablets, not legacy devices). */
function idempotencyKey(): string {
  return crypto.randomUUID();
}

export const api = {
  getVersion: () => request<{ version: string; commit: string }>("/version"),
  getTaps: () => request<Tap[]>("/taps"),
  getItems: (category?: string) => request<Item[]>(`/items${category ? `?category=${category}` : ""}`),
  // PATCH /api/taps/:id is privileged (see backend routes/taps.ts) —
  // every caller, including the narrow description/internalNotes-only
  // edit, needs creds. PATCH /api/items/:id stays ungated (unchanged).
  updateTap: (tapId: string, fields: Partial<TapWriteInput> & { description?: string; internalNotes?: string }, creds: StaffCredentials) =>
    request<Tap>(`/taps/${tapId}`, { method: "PATCH", body: JSON.stringify({ ...fields, ...creds }) }),
  createTap: (fields: TapWriteInput, creds: StaffCredentials) =>
    request<Tap>("/taps", { method: "POST", body: JSON.stringify({ ...fields, ...creds }) }),
  setTapPourSizes: (tapId: string, input: PourSizeSetupInput, creds: StaffCredentials) =>
    request<ItemVariant[]>(`/taps/${tapId}/pour-sizes`, { method: "PUT", body: JSON.stringify({ ...input, ...creds }) }),
  updateItem: (itemId: string, fields: { description?: string; internalNotes?: string }) =>
    request<Item>(`/items/${itemId}`, { method: "PATCH", body: JSON.stringify(fields) }),
  getTabs: (status?: string) => request<Tab[]>(`/tabs${status ? `?status=${status}` : ""}`),
  getTab: (id: string) => request<Tab>(`/tabs/${id}`),
  createTab: (tabName: string, cardToken?: string, tableNumber?: number, seatNumber?: number) =>
    request<Tab>("/tabs", { method: "POST", body: JSON.stringify({ tabName, cardToken, tableNumber, seatNumber }) }),

  // Table-service handheld's table picker — routine (no privilege), see
  // routes/tables.ts for why this is separate from the privileged
  // /admin/tables (which also manages each table's QR token).
  getTables: () => request<RestaurantTable[]>("/tables"),
  // Floor map's bar-seat list — same routine/no-privilege reasoning as
  // getTables, see routes/seats.ts.
  getSeats: () => request<Seat[]>("/seats"),

  // Floor Plan Setup — owner-facing, MANAGE_ADMIN_SETTINGS-gated. Table
  // creation here (unlike getTables above) is the privileged
  // /admin/tables surface: the same get-or-create route the QR-sticker
  // print script already uses, now also reachable from the map editor.
  createFloorPlanTable: (tableNumber: number, pos: { posRow: number; posCol: number }, creds: StaffCredentials) =>
    request<RestaurantTable & { qrToken: string }>("/admin/tables", {
      method: "POST",
      body: JSON.stringify({ tableNumber, ...pos, ...creds }),
    }),
  // Tables 1..tableCount (created if missing) with their QR tokens, for
  // Venue Layout's printable sticker sheet.
  getTableQrCodes: (tableCount: number, creds: StaffCredentials) =>
    request<(RestaurantTable & { qrToken: string })[]>("/admin/tables/qr-codes", {
      method: "POST",
      body: JSON.stringify({ tableCount, ...creds }),
    }),
  setTablePosition: (tableId: string, pos: { posRow: number; posCol: number } | { posRow: null; posCol: null }, creds: StaffCredentials) =>
    request<RestaurantTable>(`/admin/tables/${tableId}/position`, {
      method: "PATCH",
      body: JSON.stringify({ ...pos, ...creds }),
    }),
  createSeat: (seatNumber: number, pos: { posRow: number; posCol: number }, creds: StaffCredentials) =>
    request<Seat>("/admin/seats", { method: "POST", body: JSON.stringify({ seatNumber, ...pos, ...creds }) }),
  setSeatPosition: (seatId: string, pos: { posRow: number; posCol: number } | { posRow: null; posCol: null }, creds: StaffCredentials) =>
    request<Seat>(`/admin/seats/${seatId}/position`, { method: "PATCH", body: JSON.stringify({ ...pos, ...creds }) }),
  deleteSeat: (seatId: string, creds: StaffCredentials) =>
    request<void>(`/admin/seats/${seatId}`, { method: "DELETE", body: JSON.stringify(creds) }),
  addOrderItems: (tabId: string, variantIds: string[]) =>
    request(`/tabs/${tabId}/order-items`, {
      method: "POST",
      body: JSON.stringify({ variantIds }),
    }),
  // Void: a privileged correction for a mistake, not a routine checkout
  // path — closes the tab without payment. restoreVolume is staff's
  // explicit call at void time (see orderService.voidTab on the backend):
  // true if the items were never actually poured.
  voidTab: (tabId: string, creds: StaffCredentials, restoreVolume: boolean) =>
    request<Tab>(`/tabs/${tabId}/close`, {
      method: "PATCH",
      body: JSON.stringify({ ...creds, restoreVolume }),
    }),

  // Real payment engine, not the old fake shortcut: pre-authorize the full
  // tab amount, then capture. Each call needs its own fresh idempotency
  // key so a retried request never double-charges. saveCardForLaterUse
  // requires the guest's consent (see the checkbox in ActiveBillSidebar) —
  // it's what makes a late tip possible after this tab closes.
  preauthTab: (tabId: string, amount: number, saveCardForLaterUse = false) =>
    request<PaymentTransaction>(`/tabs/${tabId}/preauth`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey() },
      body: JSON.stringify({ amount, saveCardForLaterUse }),
    }),
  checkoutTab: (tabId: string, tip: number) =>
    request<{ tab: Tab; chargeId: string; tip: number }>(`/tabs/${tabId}/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey() },
      body: JSON.stringify({ tip }),
    }),
  // Dual-receipt (non-touch card checkout) — the counterpart to the
  // touch kiosk for terminals where it isn't eligible. Staff has already
  // preauthed (same preauthTab call above); this prints the blank-tip
  // merchant + customer receipts and parks the tab as AWAITING_TIP.
  // Settlement of the written-in tip happens later, in one batch, from
  // the cash-drawer session close flow (see settleWrittenTip and
  // listAwaitingTipTabs below) — never immediately here.
  startDualReceiptCheckout: (tabId: string) =>
    request<{ tab: Tab; print: unknown[] }>(`/tabs/${tabId}/dual-receipt-checkout`, { method: "POST", body: JSON.stringify({}) }),
  // The batch-settlement worklist CashDrawerPanel's close flow reads
  // from — every tab still awaiting its written-in tip.
  listAwaitingTipTabs: () => request<Tab[]>("/tabs?status=AWAITING_TIP"),
  settleWrittenTip: (tabId: string, tipAmount: number) =>
    request<{ tab: Tab }>(`/tabs/${tabId}/settle-written-tip`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey() },
      body: JSON.stringify({ tipAmount }),
    }),
  // Per-share, mixed-tender split checkout (SplitCheckoutStepper.tsx) —
  // the bulk one-click /split-checkout route above stays card-only and
  // untouched (scripts/stress-test*.ts call it directly); these settle
  // one share at a time so staff can pick card or cash per share.
  // idempotencyKey is caller-supplied here, unlike every other call in
  // this file — all shareCount calls of one split must reuse the SAME
  // key, not a fresh one per attempt, so the backend can tell they're the
  // same logical operation.
  splitCheckoutCardShare: (
    tabId: string,
    amount: number,
    shareCount: number,
    shareIndex: number,
    retryAttempt: number,
    idempotencyKey: string
  ) =>
    request<{ tab: Tab; transaction: PaymentTransaction }>(`/tabs/${tabId}/split-checkout/card-share`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ amount, shareCount, shareIndex, retryAttempt }),
    }),
  splitCheckoutCashShare: (
    tabId: string,
    amount: number,
    shareCount: number,
    shareIndex: number,
    retryAttempt: number,
    amountTendered: number,
    idempotencyKey: string,
    staffName?: string
  ) =>
    request<{ tab: Tab; transaction: PaymentTransaction; changeDue: number }>(`/tabs/${tabId}/split-checkout/cash-share`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ amount, shareCount, shareIndex, retryAttempt, amountTendered, staffName }),
    }),

  // Refund: privileged, scoped to one specific captured transaction (a
  // split-bill tab can have several) rather than "the tab" as a whole.
  refundTransaction: (tabId: string, transactionId: string, creds: StaffCredentials) =>
    request<PaymentTransaction>(`/tabs/${tabId}/transactions/${transactionId}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey() },
      body: JSON.stringify(creds),
    }),

  // Charges a saved card again to add a tip after the tab already closed —
  // only possible when the guest consented to saving the card at checkout
  // (preauthTab's saveCardForLaterUse). A brand-new, separate charge, not
  // an adjustment to the original transaction.
  chargeLateTip: (tabId: string, transactionId: string, amount: number, creds: StaffCredentials) =>
    request<PaymentTransaction>(`/tabs/${tabId}/transactions/${transactionId}/late-tip`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey() },
      body: JSON.stringify({ ...creds, amount }),
    }),

  // Bartender rail: guest order requests awaiting Fulfill/Reject.
  getPendingOrderRequests: () => request<GuestOrderRequest[]>("/order-requests"),
  fulfillOrderRequest: (id: string) =>
    request<GuestOrderRequest>(`/order-requests/${id}/fulfill`, { method: "PATCH" }),
  rejectOrderRequest: (id: string, reason?: string) =>
    request<GuestOrderRequest>(`/order-requests/${id}/reject`, {
      method: "PATCH",
      body: JSON.stringify({ reason }),
    }),

  // Toast POS menu CSV import: dry-run preview, then commit the (possibly
  // manager-edited) preview items.
  previewToastMenuImport: (csv: string) =>
    request<ToastImportPreview>("/menu/import/toast-csv", { method: "POST", body: JSON.stringify({ csv }) }),
  // The commit step is MANAGE_MENU_IMPORT-privileged server-side
  // (menuImport.ts) — preview stays open (never touches the database).
  commitToastMenuImport: (items: ToastParsedItem[], creds: StaffCredentials) =>
    request<ToastImportCommitResult>("/menu/import/toast-csv", { method: "POST", body: JSON.stringify({ items, ...creds }) }),

  // Venue-wide UI theme/layout (Phase 3.7). The GET is deliberately open to
  // every device (guest phones read it too); the PATCH is privileged.
  getSystemSettings: () => request<SystemSettings>("/admin/settings"),
  updateSystemSettings: (update: { themePreset?: ThemePreset; layoutPreset?: LayoutPreset }, creds: StaffCredentials) =>
    request<SystemSettings>("/admin/settings", { method: "PATCH", body: JSON.stringify({ ...update, ...creds }) }),

  // Operating-mode toggles (Manager Settings -> Operating Mode). The GET
  // is deliberately open to every device, same reasoning as
  // getSystemSettings above — a guest's own phone needs
  // atTableOrderingEnabled; the PATCH is privileged.
  getFeatureFlags: () => request<VenueFeatureFlags>("/admin/feature-flags"),
  updateFeatureFlags: (
    update: {
      tableServiceEnabled?: boolean;
      floorPlanEnabled?: boolean;
      atTableOrderingEnabled?: boolean;
      kitchenEnabled?: boolean;
      kitchenTicketMode?: KitchenTicketMode;
      kitchenPrinterIp?: string;
      flightsEnabled?: boolean;
      crowlersEnabled?: boolean;
      growlersEnabled?: boolean;
      halfPoursEnabled?: boolean;
      quarterPoursEnabled?: boolean;
      tabOpenPolicy?: TabOpenPolicy;
      tabOpenPreauthAmount?: number;
      kioskCheckoutEnabled?: boolean;
      tipTierLowPercent?: number;
      tipTierMediumPercent?: number;
      tipTierHighPercent?: number;
      signatureRetentionDays?: number;
      bottleDepositEnabled?: boolean;
      bottleDepositAmount?: number;
    },
    creds: StaffCredentials
  ) => request<VenueFeatureFlags>("/admin/feature-flags", { method: "PATCH", body: JSON.stringify({ ...update, ...creds }) }),

  // Checkout kiosk — routine part of the card-charge flow, no privilege needed.
  submitSignature: (tabId: string, imageData: string) =>
    request<{ id: string; createdAt: string }>(`/tabs/${tabId}/signature`, { method: "POST", body: JSON.stringify({ imageData }) }),

  // Backs TerminalSetupModal's save — no side effect beyond the real
  // step-up check itself (see the backend route's doc comment).
  verifyStaffCredentials: (creds: StaffCredentials) =>
    request<void>("/admin/verify-staff-credentials", { method: "POST", body: JSON.stringify(creds) }),

  // Kitchen tablet — routine, no privilege required.
  getKitchenTickets: () => request<KitchenTicket[]>("/kitchen"),
  completeKitchenTicket: (ticketId: string) => request<KitchenTicket>(`/kitchen/${ticketId}/complete`, { method: "PATCH" }),

  // Automatic pricing rules (happy hour / kick-the-keg). The list GET is
  // routine (staff-network only, no privilege) — see
  // adminPricingRules.ts's doc comment: a gated GET is impossible from a
  // browser (fetch() can't send a body on GET). Writes go through the
  // usual step-up flow.
  getPricingRules: () => request<PricingRule[]>("/admin/pricing-rules"),
  createPricingRule: (input: PricingRuleWriteInput, creds: StaffCredentials) =>
    request<PricingRule>("/admin/pricing-rules", { method: "POST", body: JSON.stringify({ ...input, ...creds }) }),
  updatePricingRule: (id: string, input: PricingRuleWriteInput, creds: StaffCredentials) =>
    request<PricingRule>(`/admin/pricing-rules/${id}`, { method: "PATCH", body: JSON.stringify({ ...input, ...creds }) }),
  deletePricingRule: (id: string, creds: StaffCredentials) =>
    request<void>(`/admin/pricing-rules/${id}`, { method: "DELETE", body: JSON.stringify(creds) }),
  activatePricingRule: (id: string, creds: StaffCredentials, expiresAt?: string) =>
    request<PricingRule>(`/admin/pricing-rules/${id}/activate`, { method: "POST", body: JSON.stringify({ expiresAt, ...creds }) }),
  deactivatePricingRule: (id: string, creds: StaffCredentials) =>
    request<PricingRule>(`/admin/pricing-rules/${id}/deactivate`, { method: "POST", body: JSON.stringify(creds) }),

  // Owner-managed sales tax categories (Beer/Wine/Food/Merch/whatever a
  // venue's jurisdiction needs). Same routine-GET / privileged-write split
  // as pricing rules above.
  getTaxCategories: () => request<TaxCategory[]>("/admin/tax-categories"),
  createTaxCategory: (input: TaxCategoryWriteInput, creds: StaffCredentials) =>
    request<TaxCategory>("/admin/tax-categories", { method: "POST", body: JSON.stringify({ ...input, ...creds }) }),
  updateTaxCategory: (id: string, input: Partial<TaxCategoryWriteInput>, creds: StaffCredentials) =>
    request<TaxCategory>(`/admin/tax-categories/${id}`, { method: "PATCH", body: JSON.stringify({ ...input, ...creds }) }),
  deleteTaxCategory: (id: string, creds: StaffCredentials) =>
    request<void>(`/admin/tax-categories/${id}`, { method: "DELETE", body: JSON.stringify(creds) }),
  // Manager Settings -> Card Payments. Every write, and every lookup at the
  // processor, needs MANAGE_PAYMENTS: these keys decide whose bank account
  // card payments are paid into.
  getPaymentSettings: () => request<PaymentSettings>("/admin/payment-settings"),
  updatePaymentSettings: (input: PaymentSettingsInput, creds: StaffCredentials) =>
    request<PaymentSettings>("/admin/payment-settings", { method: "PATCH", body: JSON.stringify({ ...input, ...creds }) }),
  listStripeReaders: (creds: StaffCredentials) =>
    request<StripeReader[]>("/admin/payment-settings/stripe-readers", { method: "POST", body: JSON.stringify(creds) }),
  getSquareSetup: (creds: StaffCredentials) =>
    request<SquareSetup>("/admin/payment-settings/square-setup", { method: "POST", body: JSON.stringify(creds) }),
  createSquareDeviceCode: (locationId: string, creds: StaffCredentials) =>
    request<{ code: string; pairBy: string | null }>("/admin/payment-settings/square-device-code", {
      method: "POST",
      body: JSON.stringify({ locationId, ...creds }),
    }),

  // Manager Settings -> Staff: accounts, their roles (privilege categories)
  // and what each role may do. All MANAGE_PRIVILEGES-gated.
  getStaffOverview: (creds: StaffCredentials) =>
    request<StaffOverview>("/admin/staff-overview", { method: "POST", body: JSON.stringify(creds) }),
  createStaffAccount: (username: string, password: string, creds: StaffCredentials) =>
    request<Omit<StaffAccount, "categories">>("/admin/staff-users", { method: "POST", body: JSON.stringify({ username, password, ...creds }) }),
  updateStaffAccount: (id: string, input: { active?: boolean; password?: string }, creds: StaffCredentials) =>
    request<Omit<StaffAccount, "categories">>(`/admin/staff-users/${id}`, { method: "PATCH", body: JSON.stringify({ ...input, ...creds }) }),
  addStaffRole: (staffUserId: string, categoryId: string, creds: StaffCredentials) =>
    request<void>(`/admin/staff-users/${staffUserId}/categories`, { method: "POST", body: JSON.stringify({ categoryId, ...creds }) }),
  removeStaffRole: (staffUserId: string, categoryId: string, creds: StaffCredentials) =>
    request<void>(`/admin/staff-users/${staffUserId}/categories/${categoryId}`, { method: "DELETE", body: JSON.stringify(creds) }),
  createRole: (name: string, creds: StaffCredentials) =>
    request<StaffRole>("/admin/privilege-categories", { method: "POST", body: JSON.stringify({ name, ...creds }) }),
  addRolePrivilege: (categoryId: string, privilegeKey: string, creds: StaffCredentials) =>
    request<void>(`/admin/privilege-categories/${categoryId}/privileges`, { method: "POST", body: JSON.stringify({ privilegeKey, ...creds }) }),
  removeRolePrivilege: (categoryId: string, privilegeKey: string, creds: StaffCredentials) =>
    request<void>(`/admin/privilege-categories/${categoryId}/privileges/${privilegeKey}`, { method: "DELETE", body: JSON.stringify(creds) }),

  // Manager Settings -> Receipts & Printer.
  getVenueSettings: () => request<VenueSettings>("/admin/venue-settings"),
  updateVenueSettings: (input: Partial<VenueSettings>, creds: StaffCredentials) =>
    request<VenueSettings>("/admin/venue-settings", { method: "PATCH", body: JSON.stringify({ ...input, ...creds }) }),

  // The individual taxes categories bundle; never deleted, only retired.
  getTaxes: () => request<Tax[]>("/admin/taxes"),
  createTax: (input: TaxWriteInput, creds: StaffCredentials) =>
    request<Tax>("/admin/taxes", { method: "POST", body: JSON.stringify({ ...input, ...creds }) }),
  updateTax: (id: string, input: Partial<TaxWriteInput>, creds: StaffCredentials) =>
    request<Tax>(`/admin/taxes/${id}`, { method: "PATCH", body: JSON.stringify({ ...input, ...creds }) }),
  setItemTaxCategory: (itemId: string, taxCategoryId: string, creds: StaffCredentials) =>
    request<Item>(`/items/${itemId}/tax-category`, { method: "PATCH", body: JSON.stringify({ taxCategoryId, ...creds }) }),

  // Cash drawer hardware config (CashDrawerSetupModal) — privileged, same
  // step-up pattern as updateSystemSettings above.
  getCashDrawerConfig: () => request<{ config: CashDrawerConfig; presets: CashDrawerModelPreset[] }>("/admin/cash-drawer/config"),
  updateCashDrawerConfig: (
    update: { modelName?: string; pulsePin?: number; pulseOnMs?: number; pulseOffMs?: number; printerIp?: string },
    creds: StaffCredentials
  ) => request<CashDrawerConfig>("/admin/cash-drawer/config", { method: "PATCH", body: JSON.stringify({ ...update, ...creds }) }),
  testKickCashDrawer: (creds: StaffCredentials) =>
    request<{ kicked: boolean; error?: string }>("/admin/cash-drawer/test-kick", { method: "POST", body: JSON.stringify(creds) }),

  // Till accounting (CashDrawerPanel). Opening/closing the shared till and
  // drops/paid-ins are routine, ungated calls; paid-out/no-sale require
  // staff credentials the same way void/refund do.
  getCurrentCashDrawerSession: () => request<CashDrawerSession | null>("/cash-drawer/sessions/current"),
  openCashDrawerSession: (startingFloat: number, staffName?: string) =>
    request<CashDrawerSession>("/cash-drawer/sessions", { method: "POST", body: JSON.stringify({ startingFloat, staffName }) }),
  closeCashDrawerSession: (sessionId: string, countedAmount: number, staffName?: string) =>
    request<CashDrawerSession>(`/cash-drawer/sessions/${sessionId}/close`, {
      method: "PATCH",
      body: JSON.stringify({ countedAmount, staffName }),
    }),
  recordCashDrawerDrop: (sessionId: string, amount: number, note?: string, staffName?: string) =>
    request<CashDrawerEvent>(`/cash-drawer/sessions/${sessionId}/drops`, { method: "POST", body: JSON.stringify({ amount, note, staffName }) }),
  recordCashDrawerPaidIn: (sessionId: string, amount: number, note?: string, staffName?: string) =>
    request<CashDrawerEvent>(`/cash-drawer/sessions/${sessionId}/paid-in`, { method: "POST", body: JSON.stringify({ amount, note, staffName }) }),
  recordCashDrawerPaidOut: (sessionId: string, amount: number, note: string, creds: StaffCredentials) =>
    request<CashDrawerEvent>(`/cash-drawer/sessions/${sessionId}/paid-out`, {
      method: "POST",
      body: JSON.stringify({ amount, note, ...creds }),
    }),
  recordCashDrawerNoSale: (sessionId: string, note: string, creds: StaffCredentials) =>
    request<CashDrawerEvent>(`/cash-drawer/sessions/${sessionId}/no-sale`, { method: "POST", body: JSON.stringify({ note, ...creds }) }),

  // Cash checkout — the tender-selection counterpart to preauthTab/checkoutTab above.
  cashCheckoutTab: (tabId: string, amountTendered: number, tip: number, staffName?: string) =>
    request<{ tab: Tab; transaction: PaymentTransaction; changeDue: number }>(`/tabs/${tabId}/cash-checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey() },
      body: JSON.stringify({ amountTendered, tip, staffName }),
    }),

  // Owner reports — POST despite being reads, so credentials ride in the
  // body the same way every other privileged action's do (see
  // adminReports.ts's doc comment on why).
  getSalesReport: (from: string, to: string, creds: StaffCredentials) =>
    request<SalesSummaryRow[]>("/admin/reports/sales", { method: "POST", body: JSON.stringify({ from, to, ...creds }) }),
  getItemSalesReport: (from: string, to: string, creds: StaffCredentials) =>
    request<ItemSalesRow[]>("/admin/reports/items", { method: "POST", body: JSON.stringify({ from, to, ...creds }) }),
  getCashReconciliationReport: (from: string, to: string, creds: StaffCredentials) =>
    request<CashReconciliationRow[]>("/admin/reports/cash", { method: "POST", body: JSON.stringify({ from, to, ...creds }) }),

  // Keg Scales management & zero-config provisioning
  getScales: () => request<Scale[]>("/admin/scales"),
  getScale: (id: string) => request<Scale>(`/admin/scales/${id}`),
  getScaleWifiConfig: () => request<ScaleWifiSummary>("/admin/scales/wifi"),
  getScaleWifiCredentials: (creds: StaffCredentials) =>
    request<{ ssid: string; password: string }>("/admin/scales/wifi/credentials", { method: "POST", body: JSON.stringify(creds) }),
  updateScaleWifiConfig: (config: ScaleWifiConfig, creds: StaffCredentials) =>
    request<ScaleWifiSummary>("/admin/scales/wifi", { method: "PATCH", body: JSON.stringify({ ...config, ...creds }) }),
  createScale: (data: Partial<Scale>, creds: StaffCredentials) =>
    request<Scale>("/admin/scales", { method: "POST", body: JSON.stringify({ ...data, ...creds }) }),
  deleteScale: (id: string, creds: StaffCredentials) =>
    request<void>(`/admin/scales/${id}`, { method: "DELETE", body: JSON.stringify(creds) }),
  triggerScaleOta: (id: string, creds: StaffCredentials, firmwareUrl?: string) =>
    request<{ triggered: boolean }>(`/admin/scales/${id}/ota`, { method: "POST", body: JSON.stringify({ firmwareUrl, ...creds }) }),
  triggerAllScalesOta: (creds: StaffCredentials, firmwareUrl?: string) =>
    request<{ triggered: boolean; count: number }>("/admin/scales/ota-all", { method: "POST", body: JSON.stringify({ firmwareUrl, ...creds }) }),
};
