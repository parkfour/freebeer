// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import type { PaymentSettings } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { defaultHttpClient, usePaymentSettings } from "../payments/index.js";
import type { HttpClient } from "../payments/adapters/GenericRESTAdapter.js";
import { StripeRestClient } from "../payments/stripeRest.js";
import { isDemoMode } from "../lib/demoMode.js";
import { SQUARE_PRODUCTION_BASE_URL, SQUARE_SANDBOX_BASE_URL, SQUARE_VERSION } from "../payments/adapters/SquareTerminalAdapter.js";

// The card processor the owner sets in Manager Settings -> Payments. Saving
// switches checkout over immediately (payments/index.ts usePaymentSettings);
// no restart, no .env.prod edit.

const ID = "global";
const PROVIDERS = ["MOCK", "STRIPE_TERMINAL", "SQUARE_TERMINAL"] as const;
const GUEST_PROVIDERS = ["MOCK", "STRIPE"] as const;

export class InvalidPaymentSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPaymentSettingsError";
  }
}

/** A processor call that failed: bad key, wrong account, network down. Its message is shown to the owner as-is. */
export class ProcessorLookupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProcessorLookupError";
  }
}

/** Loads the saved settings into payments/index.ts; called once at startup. No row = keep using .env.prod. */
export async function loadPaymentSettings(): Promise<void> {
  // The public demo always runs in practice mode, whatever is in the database.
  if (isDemoMode()) return usePaymentSettings(null);
  usePaymentSettings(await prisma.paymentSettings.findUnique({ where: { id: ID } }));
}

/** "…a1b2": enough for the owner to recognise which key is saved, never the key. */
function hint(secret: string | null): string | null {
  return secret ? `…${secret.slice(-4)}` : null;
}

function stripeMode(key: string | null): "test" | "live" | null {
  if (!key) return null;
  return /_test_/.test(key) ? "test" : "live";
}

export interface PaymentSettingsView {
  /** "env": nothing saved yet, so .env.prod's PAYMENT_PROVIDER settings still apply. */
  source: "settings" | "env";
  provider: string;
  guestProvider: string;
  stripe: { secretKeySet: boolean; secretKeyHint: string | null; mode: "test" | "live" | null; publishableKey: string | null; readerId: string | null };
  square: { accessTokenSet: boolean; accessTokenHint: string | null; environment: string; locationId: string | null; deviceId: string | null };
}

function toView(s: PaymentSettings | null): PaymentSettingsView {
  return {
    source: s ? "settings" : "env",
    provider: s?.provider ?? process.env.PAYMENT_PROVIDER ?? "MOCK",
    guestProvider: s?.guestProvider ?? (process.env.GUEST_PAYMENT_PROVIDER === "STRIPE" ? "STRIPE" : "MOCK"),
    stripe: {
      secretKeySet: Boolean(s?.stripeSecretKey),
      secretKeyHint: hint(s?.stripeSecretKey ?? null),
      mode: stripeMode(s?.stripeSecretKey ?? null),
      publishableKey: s?.stripePublishableKey ?? null,
      readerId: s?.stripeReaderId ?? null,
    },
    square: {
      accessTokenSet: Boolean(s?.squareAccessToken),
      accessTokenHint: hint(s?.squareAccessToken ?? null),
      environment: s?.squareEnvironment ?? "production",
      locationId: s?.squareLocationId ?? null,
      deviceId: s?.squareDeviceId ?? null,
    },
  };
}

export async function getPaymentSettingsView(): Promise<PaymentSettingsView> {
  return toView(await prisma.paymentSettings.findUnique({ where: { id: ID } }));
}

export interface PaymentSettingsInput {
  provider?: unknown;
  guestProvider?: unknown;
  /** A string sets the field, null clears it, absent keeps what's saved. */
  stripeSecretKey?: unknown;
  stripePublishableKey?: unknown;
  stripeReaderId?: unknown;
  squareAccessToken?: unknown;
  squareEnvironment?: unknown;
  squareLocationId?: unknown;
  squareDeviceId?: unknown;
}

function optionalString(value: unknown, field: string): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value !== "string") throw new InvalidPaymentSettingsError(`${field} must be text.`);
  return value.trim() || null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T | undefined {
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) throw new InvalidPaymentSettingsError(`${field} must be one of ${allowed.join(", ")}.`);
  return value as T;
}

/** Saves the owner's changes and switches checkout to them straight away. */
export async function updatePaymentSettings(input: PaymentSettingsInput): Promise<PaymentSettingsView> {
  const existing = await prisma.paymentSettings.findUnique({ where: { id: ID } });
  const changes = {
    provider: oneOf(input.provider, PROVIDERS, "provider"),
    guestProvider: oneOf(input.guestProvider, GUEST_PROVIDERS, "guestProvider"),
    stripeSecretKey: optionalString(input.stripeSecretKey, "stripeSecretKey"),
    stripePublishableKey: optionalString(input.stripePublishableKey, "stripePublishableKey"),
    stripeReaderId: optionalString(input.stripeReaderId, "stripeReaderId"),
    squareAccessToken: optionalString(input.squareAccessToken, "squareAccessToken"),
    squareEnvironment: oneOf(input.squareEnvironment, ["production", "sandbox"] as const, "squareEnvironment"),
    squareLocationId: optionalString(input.squareLocationId, "squareLocationId"),
    squareDeviceId: optionalString(input.squareDeviceId, "squareDeviceId"),
  };
  const defined = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
  validate({ ...EMPTY, ...existing, ...defined });

  const saved = await prisma.paymentSettings.upsert({ where: { id: ID }, create: { id: ID, ...defined }, update: defined });
  usePaymentSettings(saved);
  return toView(saved);
}

type SettingsFields = Omit<PaymentSettings, "id" | "updatedAt">;

const EMPTY: SettingsFields = {
  provider: "MOCK",
  stripeSecretKey: null,
  stripePublishableKey: null,
  stripeReaderId: null,
  squareAccessToken: null,
  squareEnvironment: "production",
  squareLocationId: null,
  squareDeviceId: null,
  guestProvider: "MOCK",
};

// What has to be in place for the chosen processor to actually charge a card.
function validate(s: SettingsFields): void {
  if (s.stripeSecretKey && !/^(sk|rk)_(test|live)_\w+$/.test(s.stripeSecretKey)) {
    throw new InvalidPaymentSettingsError("That doesn't look like a Stripe secret key: it should start with sk_live_ or sk_test_ (or rk_ for a restricted key).");
  }
  if (s.stripePublishableKey && !/^pk_(test|live)_\w+$/.test(s.stripePublishableKey)) {
    throw new InvalidPaymentSettingsError("That doesn't look like a Stripe publishable key: it should start with pk_live_ or pk_test_.");
  }
  if (s.stripeSecretKey && s.stripePublishableKey && stripeMode(s.stripeSecretKey) !== stripeMode(s.stripePublishableKey)) {
    throw new InvalidPaymentSettingsError("The Stripe keys don't match: one is a test key and the other a live key. Copy both from the same mode.");
  }
  if (s.provider === "STRIPE_TERMINAL" && !(s.stripeSecretKey && s.stripeReaderId)) {
    throw new InvalidPaymentSettingsError("To take cards with Stripe, save your secret key and choose a card reader first.");
  }
  if (s.provider === "SQUARE_TERMINAL" && !(s.squareAccessToken && s.squareDeviceId)) {
    throw new InvalidPaymentSettingsError("To take cards with Square, save your access token and pair a Square Terminal first.");
  }
  if (s.guestProvider === "STRIPE" && !(s.stripeSecretKey && s.stripePublishableKey)) {
    throw new InvalidPaymentSettingsError("For guests to pay from their phones, save both Stripe keys (secret and publishable) first.");
  }
}

async function savedOrThrow(): Promise<PaymentSettings> {
  const s = await prisma.paymentSettings.findUnique({ where: { id: ID } });
  if (!s) throw new ProcessorLookupError("Save your processor's key first.");
  return s;
}

function processorMessage(name: string, status: number, json: Record<string, unknown>): string {
  if (status === 401) return `${name} didn't accept the saved key. Check you copied all of it, from the right account and mode.`;
  const stripeError = (json.error as { message?: string } | undefined)?.message;
  const squareError = (json.errors as { detail?: string }[] | undefined)?.[0]?.detail;
  return stripeError ?? squareError ?? `${name} returned an error (${status}).`;
}

export interface StripeReader {
  id: string;
  label: string | null;
  deviceType: string | null;
  status: string | null;
  locationId: string | null;
}

/** The card readers registered to the saved Stripe account, for the owner to pick from. */
export async function listStripeReaders(http: HttpClient = defaultHttpClient): Promise<StripeReader[]> {
  const s = await savedOrThrow();
  if (!s.stripeSecretKey) throw new ProcessorLookupError("Save your Stripe secret key first.");
  let result;
  try {
    result = await new StripeRestClient(http, s.stripeSecretKey).get("/terminal/readers?limit=100");
  } catch {
    throw new ProcessorLookupError("Couldn't reach Stripe. Check this server's internet connection.");
  }
  if (result.status !== 200) throw new ProcessorLookupError(processorMessage("Stripe", result.status, result.json));
  return ((result.json.data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    label: (r.label as string | undefined) ?? null,
    deviceType: (r.device_type as string | undefined) ?? null,
    status: (r.status as string | undefined) ?? null,
    locationId: (r.location as string | undefined) ?? null,
  }));
}

async function squareRequest(s: PaymentSettings, method: string, path: string, http: HttpClient, body?: unknown) {
  if (!s.squareAccessToken) throw new ProcessorLookupError("Save your Square access token first.");
  const base = s.squareEnvironment === "sandbox" ? SQUARE_SANDBOX_BASE_URL : SQUARE_PRODUCTION_BASE_URL;
  let res;
  try {
    res = await http(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${s.squareAccessToken}`, "Content-Type": "application/json", "Square-Version": SQUARE_VERSION },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ProcessorLookupError("Couldn't reach Square. Check this server's internet connection.");
  }
  const json = (await res.json()) as Record<string, unknown>;
  if (res.status < 200 || res.status >= 300) throw new ProcessorLookupError(processorMessage("Square", res.status, json));
  return json;
}

export interface SquareSetup {
  locations: { id: string; name: string }[];
  /** Terminals signed in with a pairing code; deviceId is what checkout charges on. */
  devices: { deviceId: string; name: string | null; locationId: string | null }[];
}

/** The saved Square account's locations and paired Terminals. */
export async function getSquareSetup(http: HttpClient = defaultHttpClient): Promise<SquareSetup> {
  const s = await savedOrThrow();
  const [locations, codes] = await Promise.all([
    squareRequest(s, "GET", "/locations", http),
    squareRequest(s, "GET", "/devices/codes?status=PAIRED&product_type=TERMINAL_API", http),
  ]);
  return {
    locations: ((locations.locations ?? []) as Record<string, unknown>[]).map((l) => ({ id: String(l.id), name: String(l.name ?? l.id) })),
    devices: ((codes.device_codes ?? []) as Record<string, unknown>[])
      .filter((c) => c.device_id)
      .map((c) => ({ deviceId: String(c.device_id), name: (c.name as string | undefined) ?? null, locationId: (c.location_id as string | undefined) ?? null })),
  };
}

/** A sign-in code to type on a Square Terminal ("Sign in with device code"), pairing it to this POS. */
export async function createSquareDeviceCode(locationId: unknown, http: HttpClient = defaultHttpClient): Promise<{ code: string; pairBy: string | null }> {
  if (typeof locationId !== "string" || !locationId) throw new InvalidPaymentSettingsError("Choose the Square location the Terminal belongs to.");
  const s = await savedOrThrow();
  const json = await squareRequest(s, "POST", "/devices/codes", http, {
    idempotency_key: randomUUID(),
    device_code: { product_type: "TERMINAL_API", location_id: locationId, name: "freebeer" },
  });
  const code = json.device_code as Record<string, unknown> | undefined;
  if (!code?.code) throw new ProcessorLookupError("Square didn't return a pairing code. Try again.");
  return { code: String(code.code), pairBy: (code.pair_by as string | undefined) ?? null };
}
