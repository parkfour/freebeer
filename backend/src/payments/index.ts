// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { PaymentRegistry } from "./PaymentRegistry.js";
import { MockAdapter } from "./adapters/MockAdapter.js";
import { WebWalletAdapter } from "./adapters/WebWalletAdapter.js";
import { GenericRESTAdapter, type HttpClient } from "./adapters/GenericRESTAdapter.js";
import { StripeTerminalAdapter } from "./adapters/StripeTerminalAdapter.js";
import { SquareTerminalAdapter } from "./adapters/SquareTerminalAdapter.js";
import type { PaymentAdapter } from "./PaymentAdapter.js";
import type { PaymentSettings } from "@prisma/client";

export * from "./PaymentAdapter.js";
export { PaymentStateMachine, InvalidPaymentTransitionError } from "./PaymentStateMachine.js";
export { PaymentRegistry, UnknownProviderError } from "./PaymentRegistry.js";
export { MockAdapter } from "./adapters/MockAdapter.js";
export { WebWalletAdapter } from "./adapters/WebWalletAdapter.js";
export { GenericRESTAdapter } from "./adapters/GenericRESTAdapter.js";
export { StripeTerminalAdapter } from "./adapters/StripeTerminalAdapter.js";
export { SquareTerminalAdapter } from "./adapters/SquareTerminalAdapter.js";

// Exported (not just used internally) so tests can drive a REST adapter
// over a real HTTP round-trip against a local test server, exercising the
// exact same fetch-based client production uses — not a mocked HttpClient.
export const defaultHttpClient: HttpClient = async (url, init) => {
  const res = await fetch(url, init);
  return { status: res.status, json: () => res.json() };
};

let registry: PaymentRegistry | null = null;

/**
 * The process-wide adapter registry, with every built-in adapter
 * registered under its provider id. Adapters are constructed lazily —
 * registering a factory here does not call any processor's API or read
 * any config until something actually load()s that provider id.
 */
export function getPaymentRegistry(): PaymentRegistry {
  if (!registry) {
    registry = new PaymentRegistry();
    registry.register("MOCK", () => new MockAdapter());
    registry.register("WEB_WALLET", () => new WebWalletAdapter());
    registry.register("STRIPE_TERMINAL", () => new StripeTerminalAdapter(defaultHttpClient));
    registry.register("SQUARE_TERMINAL", () => new SquareTerminalAdapter(defaultHttpClient));
    registry.register("GENERIC_REST_WEBHOOK", () => new GenericRESTAdapter(defaultHttpClient));
  }
  return registry;
}

/** Test hook: force a fresh registry (and thus fresh adapter instances) on the next getPaymentRegistry() call. */
export function resetPaymentRegistry(): void {
  registry = null;
}

// The owner's saved payment settings (Manager Settings -> Payments), loaded
// at startup and on every save by services/paymentSettingsService.ts. Once
// saved they replace the PAYMENT_PROVIDER* / GUEST_PAYMENT_PROVIDER* env
// vars below, which keep applying until then (and in tests, which never
// load the row).
let savedSettings: PaymentSettings | null = null;

/** Switches to (or, with null, away from) the owner's saved settings, dropping adapters built from the old ones. */
export function usePaymentSettings(settings: PaymentSettings | null): void {
  savedSettings = settings;
  registry?.reset();
}

function savedProviderConfig(s: PaymentSettings): Record<string, unknown> {
  if (s.provider === "STRIPE_TERMINAL") return { secretKey: s.stripeSecretKey, readerId: s.stripeReaderId };
  if (s.provider === "SQUARE_TERMINAL") return { accessToken: s.squareAccessToken, deviceId: s.squareDeviceId, environment: s.squareEnvironment };
  return {};
}

/** PAYMENT_PROVIDER selects which registered provider id staff checkout uses; defaults to the hardware/credential-free mock. */
export function getActiveProviderId(): string {
  if (savedSettings) return savedSettings.provider;
  return process.env.PAYMENT_PROVIDER ?? "MOCK";
}

/**
 * Whether a payment taken now through `providerId` is practice, not real
 * money: the mock card providers always are; cash is while the install is
 * still in practice mode (neither staff nor guest card processor connected).
 */
export function isPracticeSale(providerId: string): boolean {
  if (providerId === "MOCK" || providerId === "WEB_WALLET") return true;
  if (providerId === "CASH") return getActiveProviderId() === "MOCK" && getGuestPaymentMode() === "MOCK";
  return false;
}

/** PAYMENT_PROVIDER_CONFIG is a JSON object string with whatever fields the active provider's adapter needs (see each adapter's initialize()). */
export function getActiveProviderConfig(): Record<string, unknown> {
  if (savedSettings) return savedProviderConfig(savedSettings);
  const raw = process.env.PAYMENT_PROVIDER_CONFIG;
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("PAYMENT_PROVIDER_CONFIG is not valid JSON.");
  }
}

/** The staff-facing terminal adapter, per PAYMENT_PROVIDER / PAYMENT_PROVIDER_CONFIG. */
export async function getStaffPaymentAdapter(): Promise<PaymentAdapter> {
  return getPaymentRegistry().load(getActiveProviderId(), getActiveProviderConfig());
}

/** The guest mobile portal's mock checkout adapter — always the digital-wallet stub, never the physical terminal. Used when getGuestPaymentMode() is "MOCK". */
export async function getGuestWalletAdapter(): Promise<PaymentAdapter> {
  return getPaymentRegistry().load("WEB_WALLET", {});
}

/**
 * Whether the guest self-checkout portal processes a real Stripe payment
 * or the WEB_WALLET mock — separate from getActiveProviderId's staff
 * PAYMENT_PROVIDER, since a taproom might run a real staff Terminal while
 * still keeping guest self-checkout as the no-credentials mock (or vice
 * versa isn't meaningful, but the two are independently configured
 * either way). Defaults to MOCK so dev/CI/no-credentials keeps working
 * exactly as it does today.
 */
export function getGuestPaymentMode(): "MOCK" | "STRIPE" {
  if (savedSettings) return savedSettings.guestProvider === "STRIPE" ? "STRIPE" : "MOCK";
  return process.env.GUEST_PAYMENT_PROVIDER === "STRIPE" ? "STRIPE" : "MOCK";
}

/**
 * Not routed through PaymentRegistry/PaymentAdapter like the staff
 * providers — guest Stripe checkout is a bespoke service
 * (guestStripeCheckoutService.ts), not an adapter, so this just parses
 * the two fields it needs directly.
 */
export function getGuestStripeConfig(): { secretKey: string; publishableKey: string } {
  if (savedSettings) {
    const { stripeSecretKey: secretKey, stripePublishableKey: publishableKey } = savedSettings;
    if (!secretKey || !publishableKey) throw new Error("Guest Stripe checkout is on, but the Stripe keys aren't both saved in Manager Settings -> Payments.");
    return { secretKey, publishableKey };
  }
  const raw = process.env.GUEST_PAYMENT_PROVIDER_CONFIG;
  if (!raw) {
    throw new Error("GUEST_PAYMENT_PROVIDER is 'STRIPE' but GUEST_PAYMENT_PROVIDER_CONFIG is not set.");
  }
  let config: Record<string, unknown>;
  try {
    config = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("GUEST_PAYMENT_PROVIDER_CONFIG is not valid JSON.");
  }
  const { secretKey, publishableKey } = config;
  if (typeof secretKey !== "string" || !secretKey) {
    throw new Error("GUEST_PAYMENT_PROVIDER_CONFIG requires a string 'secretKey'.");
  }
  if (typeof publishableKey !== "string" || !publishableKey) {
    throw new Error("GUEST_PAYMENT_PROVIDER_CONFIG requires a string 'publishableKey'.");
  }
  return { secretKey, publishableKey };
}
