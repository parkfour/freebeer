// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { request } from "./api";
import type { GuestOrderRequest, Item, Tab, Tap, VenueFeatureFlags } from "../types";

export type TipSelection = { type: "percent"; percent: 18 | 20 | 25 } | { type: "custom"; amount: number };

/** GUEST_PAYMENT_PROVIDER unset (the default): checkout already fully resolved via the digital-wallet mock. */
export interface GuestCheckoutStartMockResult {
  mock: true;
  tab: Tab;
  chargeId?: string;
  tip: number;
  subtotal: number;
  tax: number;
}

/** GUEST_PAYMENT_PROVIDER=STRIPE: a PaymentIntent was created — mount the Payment Element against clientSecret next. */
export interface GuestCheckoutStartStripeResult {
  mock: false;
  transactionId: string;
  clientSecret: string;
  publishableKey: string;
  subtotal: number;
  tax: number;
  tip: number;
}

export type GuestCheckoutStartResult = GuestCheckoutStartMockResult | GuestCheckoutStartStripeResult;

export type GuestCheckoutFinalizeResult = { stillProcessing: true } | { stillProcessing?: false; tab: Tab; chargeId?: string };

export const guestApi = {
  getMenu: () => request<{ taps: Tap[]; items: Item[]; breweryName?: string }>("/guest/menu"),

  // Un-gated (see backend routes/adminFeatureFlags.ts) — a guest's own
  // phone needs atTableOrderingEnabled to know whether to even show
  // ordering UI, independent of the staff-facing Manager Settings screen
  // that writes it.
  getFeatureFlags: () => request<VenueFeatureFlags>("/admin/feature-flags"),

  // Keyed by the table's opaque QR token, not its (guessable, sequential)
  // table number — see the backend Table model's doc comment. The server
  // tells us tableNumber back so the UI can still say "Table 7" without
  // the client having to know or trust that number itself.
  getTableTab: (qrToken: string) =>
    request<{ tab: Tab | null; tableNumber: number }>(`/guest/tables/${qrToken}/tab`),

  startTab: (qrToken: string, tabName: string) =>
    request<{ tab: Tab; tableNumber: number }>(`/guest/tables/${qrToken}/tab`, {
      method: "POST",
      body: JSON.stringify({ tabName }),
    }),

  getTab: (tabId: string) => request<{ tab: Tab }>(`/guest/tabs/${tabId}`),

  submitOrderRequests: (tabId: string, variantIds: string[], clientRequestId?: string) =>
    request<GuestOrderRequest[]>(`/guest/tabs/${tabId}/order-requests`, {
      method: "POST",
      body: JSON.stringify({ variantIds, clientRequestId }),
    }),

  // Every idempotency-keyed write needs a fresh key per attempt, same
  // convention as the staff-facing api.ts — a retried /start (e.g. after
  // a flaky connection) must resume the same checkout, not start a
  // second one.
  startCheckout: (tabId: string, tip: TipSelection) =>
    request<GuestCheckoutStartResult>(`/guest/tabs/${tabId}/checkout/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify(tip.type === "percent" ? { tipPercent: tip.percent } : { tipAmount: tip.amount }),
    }),

  finalizeCheckout: (tabId: string, transactionId: string) =>
    request<GuestCheckoutFinalizeResult>(`/guest/tabs/${tabId}/checkout/finalize`, {
      method: "POST",
      body: JSON.stringify({ transactionId }),
    }),
};
