// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

export type ItemCategory = "DRAFT" | "CAN_BOTTLE" | "MERCH" | "FOOD";
export type TabStatus = "OPEN" | "CLOSED" | "PAID" | "AWAITING_TIP";
export type GuestOrderRequestStatus = "PENDING" | "FULFILLED" | "REJECTED";

// Venue-wide UI configuration (Phase 3.7) — mirrors backend
// systemSettingsService.ts's THEME_PRESETS/LAYOUT_PRESETS.
export type ThemePreset = "toast-dark" | "square-light" | "clover-tactile";
export type LayoutPreset = "toast" | "square";

export interface SystemSettings {
  id: string;
  themePreset: ThemePreset;
  layoutPreset: LayoutPreset;
  updatedAt: string;
}

export type KitchenTicketMode = "TABLET" | "PRINTER" | "BOTH";

/** How a new tab gets opened venue-wide — see ARCHITECTURE.md's "Owner-configurable tab-opening policy" section. */
export type TabOpenPolicy = "NAME_ONLY" | "CARD_FOR_ID" | "CARD_PREAUTH";

export interface VenueFeatureFlags {
  id: string;
  tableServiceEnabled: boolean;
  /** Tabs at bar seats/tables on the floor map, or false for "just tabs" (a New Tab button). */
  floorPlanEnabled: boolean;
  atTableOrderingEnabled: boolean;
  kitchenEnabled: boolean;
  kitchenTicketMode: KitchenTicketMode;
  kitchenPrinterIp: string | null;
  /** Every pour size except full pour — full pour is never disableable, in code and in the UI. */
  flightsEnabled: boolean;
  crowlersEnabled: boolean;
  growlersEnabled: boolean;
  halfPoursEnabled: boolean;
  quarterPoursEnabled: boolean;
  tabOpenPolicy: TabOpenPolicy;
  /** Only meaningful when tabOpenPolicy is CARD_PREAUTH. A Decimal column, so JSON-serialized as a string like every other money field (e.g. ItemVariant.price) — parse with Number() before use. */
  tabOpenPreauthAmount: string;
  /** Customer-facing touch checkout kiosk (tip tiers + on-screen signature) — card tender only, see ARCHITECTURE.md. */
  kioskCheckoutEnabled: boolean;
  /** Percentages (1-100), not dollar amounts. */
  tipTierLowPercent: number;
  tipTierMediumPercent: number;
  tipTierHighPercent: number;
  /** Days a captured signature is kept before SignatureRetentionService purges it. */
  signatureRetentionDays: number;
  /** State-mandated per-CAN_BOTTLE-item deposit — defaults off, see the backend schema's doc comment. */
  bottleDepositEnabled: boolean;
  /** Dollar amount, only meaningful when bottleDepositEnabled is true. A Decimal column, JSON-serialized as a string — parse with Number() before use. */
  bottleDepositAmount: string;
  updatedAt: string;
}

/**
 * FULL_POUR is the anchor a tap is set up with (whatever size/price the
 * owner chooses); HALF_POUR/QUARTER_POUR are always a fraction of that
 * tap's own full pour; CROWLER/GROWLER are fixed real container sizes
 * (32oz/64oz) priced per-tap by the owner. Set only by TapSetupModal —
 * never guessed from a variant's name.
 */
export type PourSizeType = "FULL_POUR" | "HALF_POUR" | "QUARTER_POUR" | "FLIGHT" | "CROWLER" | "GROWLER";

/** The write shape for PUT /api/taps/:id/pour-sizes — fullPour is always required, everything else optional (omitting one removes that size from the tap). */
export interface PourSizeSetupInput {
  beerName: string;
  fullPour: { volumeOz: number; price: number };
  halfPourPrice?: number;
  quarterPourPrice?: number;
  crowlerPrice?: number;
  growlerPrice?: number;
  flightPrice?: number;
}

export type KitchenTicketStatus = "PENDING" | "DONE";

export interface KitchenTicket {
  id: string;
  orderItemId: string;
  tabId: string;
  tableNumber: number | null;
  status: KitchenTicketStatus;
  createdAt: string;
  completedAt: string | null;
  orderItem?: OrderItem;
  tab?: Tab;
}

export type PricingRuleScopeType = "CATEGORY" | "TAP" | "ITEM" | "VARIANT";
export type PricingRuleScheduleType = "RECURRING" | "DATE_RANGE" | "MANUAL";
export type PricingRuleDiscountType = "PERCENT_OFF" | "AMOUNT_OFF" | "FLAT_PRICE";

export interface PricingRule {
  id: string;
  name: string;
  active: boolean;
  scopeType: PricingRuleScopeType;
  categoryScope: ItemCategory | null;
  tapId: string | null;
  itemId: string | null;
  variantId: string | null;
  scheduleType: PricingRuleScheduleType;
  recurringDaysOfWeek: number[];
  recurringStartTime: string | null;
  recurringEndTime: string | null;
  rangeStart: string | null;
  rangeEnd: string | null;
  manualActivatedAt: string | null;
  manualExpiresAt: string | null;
  discountType: PricingRuleDiscountType;
  discountValue: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaxCategoryWriteInput {
  name: string;
  taxIds: string[];
  isDefault?: boolean;
}

/** Create/update shape for a Tax; amount as a number (the API returns it as a decimal string). Retire with active: false — taxes are never deleted. */
export interface TaxWriteInput {
  name: string;
  kind: Tax["kind"];
  amount: number;
  compound: boolean;
  sortOrder: number;
  active: boolean;
}

/** The write shape for creating/updating a rule — everything except id/createdAt/updatedAt/manualActivatedAt/manualExpiresAt (the latter two are only ever set via activate/deactivate). */
export interface PricingRuleWriteInput {
  name: string;
  active?: boolean;
  scopeType: PricingRuleScopeType;
  categoryScope?: ItemCategory;
  tapId?: string;
  itemId?: string;
  variantId?: string;
  scheduleType: PricingRuleScheduleType;
  recurringDaysOfWeek?: number[];
  recurringStartTime?: string;
  recurringEndTime?: string;
  rangeStart?: string;
  rangeEnd?: string;
  discountType: PricingRuleDiscountType;
  discountValue: number;
}

export interface RestaurantTable {
  id: string;
  tableNumber: number;
  /** Position on the floor map — null iff not yet placed by Floor Plan Setup. */
  posRow?: number | null;
  posCol?: number | null;
}

/** A bar seat on the floor map — see RestaurantTable; same shape, independent identity, no guest-QR token. */
export interface Seat {
  id: string;
  seatNumber: number;
  posRow?: number | null;
  posCol?: number | null;
}

export interface Tap {
  id: string;
  tapNumber: number;
  beerName: string;
  style: string;
  abv: number;
  kegCapacityOz: number;
  remainingOz: number;
  tareWeightLbs?: number | null;
  finalGravity?: number | null;
  temperatureC?: number | null;
  active: boolean;
  /** Guest-facing marketing copy. */
  description?: string | null;
  /** Staff-only — tasting notes, allergens, etc. Never shown to guests. */
  internalNotes?: string | null;
  /** Whether an active pricing rule discounts any variant poured from this tap right now — tap cards show no price, so this drives a badge instead (see TapButton.tsx/GuestTapCard.tsx). */
  discounted?: boolean;
}

/** The write shape for creating/editing a tap's own fields (POST/PATCH /api/taps) — used by TapSetupModal alongside PourSizeSetupInput. */
export interface TapWriteInput {
  tapNumber: number;
  beerName: string;
  style: string;
  abv: number;
  kegCapacityOz: number;
  remainingOz?: number;
  tareWeightLbs?: number | null;
  finalGravity?: number | null;
  temperatureC?: number | null;
  active?: boolean;
}

export interface Scale {
  id: string;
  tapNumber: number | null;
  macAddress: string;
  hardwareSpec: string | null;
  firmwareVersion: string;
  ipAddress: string | null;
  bootReason: string | null;
  rssi: number | null;
  lastSeenAt: string | null;
  lastWeightLbs: number | null;
  calibrationFactor: number;
  createdAt: string;
  updatedAt: string;
  tap?: {
    id: string;
    beerName: string;
    style: string;
    remainingOz: number;
    kegCapacityOz: number;
    tareWeightLbs: number | null;
    finalGravity: number | null;
    temperatureC: number | null;
  } | null;
}

/** What the scales' Wi-Fi form saves; an empty password keeps the saved one. */
export interface ScaleWifiConfig {
  ssid: string;
  password?: string;
}

/** What GET /api/admin/scales/wifi returns: never the password itself. */
export interface ScaleWifiSummary {
  ssid: string | null;
  hasPassword: boolean;
}

export interface ItemVariant {
  id: string;
  itemId: string;
  name: string;
  price: string;
  volumeOz: number | null;
  associatedTapId: string | null;
  associatedTap?: Tap | null;
  pourSizeType?: PourSizeType | null;
  sku?: string | null;
  /** Set only when an active pricing rule changed `price` from this — the pre-discount price, for a struck-through display. */
  originalPrice?: number | null;
  /** The active pricing rule's name (e.g. "Happy Hour", "Kick the Keg: Foggy Ridge Haze"), present only alongside originalPrice. */
  ruleName?: string | null;
}

/** One tax the venue charges (backend Tax model); `amount` is percent for PERCENT, dollars per item for FLAT_PER_ITEM. */
export interface Tax {
  id: string;
  name: string;
  kind: "PERCENT" | "FLAT_PER_ITEM";
  amount: string;
  compound: boolean;
  sortOrder: number;
  active: boolean;
}

/** Owner-managed sales tax rate bucket (Beer/Wine/Food/Merch/whatever a venue's jurisdiction needs) — see backend TaxCategory's schema doc comment. Every Item is assigned exactly one, always. */
export interface TaxCategory {
  id: string;
  name: string;
  isDefault: boolean;
  /** The taxes this category charges; present wherever tax is computed or shown. */
  taxes?: Tax[];
}

export interface Item {
  id: string;
  name: string;
  category: ItemCategory;
  active: boolean;
  taxCategoryId: string;
  taxCategory?: TaxCategory;
  /** Guest-facing marketing copy. */
  description?: string | null;
  /** Staff-only — never shown to guests. */
  internalNotes?: string | null;
  variants: ItemVariant[];
}

export interface OrderItem {
  id: string;
  tabId: string;
  variantId: string;
  price: string;
  volumeOzDeducted: number;
  createdAt: string;
  variant?: ItemVariant & { item?: Item };
}

export interface GuestOrderRequest {
  id: string;
  tabId: string;
  variantId: string;
  status: GuestOrderRequestStatus;
  orderItemId: string | null;
  createdAt: string;
  resolvedAt: string | null;
  variant?: ItemVariant & { item?: Item; associatedTap?: Tap | null };
  tab?: Tab;
}

export type PaymentTransactionState = "PENDING" | "AUTHORIZED" | "CAPTURED" | "FAILED" | "REFUNDED";

export interface PaymentTransaction {
  id: string;
  tabId: string;
  providerId: string;
  state: PaymentTransactionState;
  amount: string;
  tipAmount: string;
  providerTransactionId: string | null;
  createdAt: string;
  // Set on a FAILED transaction (a decline) — surfaced to staff so
  // SplitCheckoutStepper can show why a card share was declined.
  declineReason?: string | null;
  // Set together, only when the guest consented to saving their card at
  // checkout AND the provider actually returned a reusable one — presence
  // of both is what makes chargeLateTip usable on this transaction.
  providerCustomerId?: string | null;
  savedPaymentMethodId?: string | null;
  // Set on a late-tip transaction, pointing back at the transaction it's a tip for.
  parentTransactionId?: string | null;
}

export interface Tab {
  id: string;
  tabName: string;
  status: TabStatus;
  openedAt: string;
  closedAt: string | null;
  cardLastFour?: string | null;
  tableNumber?: number | null;
  seatNumber?: number | null;
  orderItems: OrderItem[];
  guestOrderRequests?: GuestOrderRequest[];
  paymentTransactions?: PaymentTransaction[];
}

export interface CashDrawerConfig {
  id: string;
  printerIp: string;
  pulsePin: number;
  pulseOnMs: number;
  pulseOffMs: number;
  modelName: string | null;
  configured: boolean;
}

export interface CashDrawerModelPreset {
  modelName: string;
  label: string;
  pin: 0 | 1;
  onMs: number;
  offMs: number;
}

export type CashDrawerSessionStatus = "OPEN" | "CLOSED";

export interface CashDrawerSession {
  id: string;
  staffName: string | null;
  startingFloat: string;
  status: CashDrawerSessionStatus;
  openedAt: string;
  closedAt: string | null;
  closedByName: string | null;
  countedAmount: string | null;
  expectedAmount: string | null;
  overShort: string | null;
}

export type CashDrawerEventType = "SALE" | "REFUND" | "DROP" | "PAID_IN" | "PAID_OUT" | "NO_SALE";

export interface CashDrawerEvent {
  id: string;
  sessionId: string;
  type: CashDrawerEventType;
  amount: string;
  note: string | null;
  staffName: string | null;
  staffUserId: string | null;
  paymentTransactionId: string | null;
  createdAt: string;
}

export interface SalesSummaryRow {
  date: string;
  tender: "CASH" | "CARD";
  grossSales: number;
  tax: number;
  tips: number;
  refunds: number;
  net: number;
  /** `tax` split per tax; sums to it. */
  taxes: { name: string; amount: number }[];
}

export interface ItemSalesRow {
  itemName: string;
  variantName: string;
  quantity: number;
  revenue: number;
}

export interface CashReconciliationRow {
  sessionId: string;
  openedAt: string;
  closedAt: string | null;
  staffName: string | null;
  closedByName: string | null;
  startingFloat: number;
  countedAmount: number | null;
  expectedAmount: number | null;
  overShort: number | null;
}

// Toast POS menu CSV import (see ToastImporterModal.tsx / backend
// ToastCsvParserService.ts — these mirror ParsedItem/ParsedVariant/ParseWarning there).
export interface ToastParsedVariant {
  name: string;
  price: number;
  volumeOz: number | null;
  sku: string | null;
  rowNumber: number;
}

export interface ToastParsedItem {
  name: string;
  category: ItemCategory;
  rawCategory: string;
  requiresTapAssignment: boolean;
  variants: ToastParsedVariant[];
}

export interface ToastParseWarning {
  rowNumber: number;
  message: string;
}

export interface ToastImportPreview {
  dryRun: true;
  items: ToastParsedItem[];
  warnings: ToastParseWarning[];
}

export interface ToastImportCommitResult {
  dryRun: false;
  itemCount: number;
  variantCount: number;
  items: { id: string; name: string; category: ItemCategory; variantIds: string[] }[];
}

/** Manager Settings -> Card Payments (backend paymentSettingsService.ts). Secrets never come back, only whether each is set and its last four characters. */
export interface PaymentSettings {
  /** "env": nothing saved here yet, so .env.prod's settings still apply. */
  source: "settings" | "env";
  provider: "MOCK" | "STRIPE_TERMINAL" | "SQUARE_TERMINAL" | string;
  guestProvider: "MOCK" | "STRIPE" | string;
  stripe: { secretKeySet: boolean; secretKeyHint: string | null; mode: "test" | "live" | null; publishableKey: string | null; readerId: string | null };
  square: { accessTokenSet: boolean; accessTokenHint: string | null; environment: string; locationId: string | null; deviceId: string | null };
}

export interface PaymentSettingsInput {
  provider?: "MOCK" | "STRIPE_TERMINAL" | "SQUARE_TERMINAL";
  guestProvider?: "MOCK" | "STRIPE";
  stripeSecretKey?: string | null;
  stripePublishableKey?: string | null;
  stripeReaderId?: string | null;
  squareAccessToken?: string | null;
  squareEnvironment?: "production" | "sandbox";
  squareLocationId?: string | null;
  squareDeviceId?: string | null;
}

export interface StripeReader {
  id: string;
  label: string | null;
  deviceType: string | null;
  status: string | null;
  locationId: string | null;
}

export interface SquareSetup {
  locations: { id: string; name: string }[];
  devices: { deviceId: string; name: string | null; locationId: string | null }[];
}

/** Receipt header and receipt printer (backend venueSettingsService.ts). */
export interface VenueSettings {
  breweryName: string;
  breweryAddress: string;
  printerIp: string;
}

/** Manager Settings -> Staff (backend routes/adminPrivileges.ts). A role is a privilege category. */
export interface StaffAccount {
  id: string;
  username: string;
  active: boolean;
  createdAt: string;
  categories: { id: string; name: string }[];
}

export interface Privilege {
  id: string;
  key: string;
  description: string;
}

export interface StaffRole {
  id: string;
  name: string;
  privileges: Privilege[];
}

export interface StaffOverview {
  staffUsers: StaffAccount[];
  categories: StaffRole[];
  privileges: Privilege[];
}
