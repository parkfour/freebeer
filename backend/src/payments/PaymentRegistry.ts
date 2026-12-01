// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PaymentAdapter } from "./PaymentAdapter.js";

export class UnknownProviderError extends Error {
  constructor(public providerId: string) {
    super(`No payment adapter is registered for provider id "${providerId}".`);
    this.name = "UnknownProviderError";
  }
}

/**
 * Dynamically loads and caches configured payment adapters by provider id
 * (e.g. "STRIPE_TERMINAL", "SQUARE_TERMINAL", "GENERIC_REST_WEBHOOK") —
 * plugging in a new processor is registering a factory here, not editing
 * any call site that uses PaymentAdapter.
 */
export class PaymentRegistry {
  private factories = new Map<string, () => PaymentAdapter>();
  private loaded = new Map<string, PaymentAdapter>();

  register(providerId: string, factory: () => PaymentAdapter): void {
    this.factories.set(providerId, factory);
  }

  registeredProviderIds(): string[] {
    return [...this.factories.keys()];
  }

  /** Loads (constructing + initializing on first call) and caches the adapter for a provider id. */
  async load(providerId: string, config: Record<string, unknown>): Promise<PaymentAdapter> {
    const existing = this.loaded.get(providerId);
    if (existing) return existing;

    const factory = this.factories.get(providerId);
    if (!factory) throw new UnknownProviderError(providerId);

    const adapter = factory();
    await adapter.initialize(config);
    this.loaded.set(providerId, adapter);
    return adapter;
  }

  /** Returns an already-loaded adapter. Throws if load() hasn't been called for this provider id yet. */
  get(providerId: string): PaymentAdapter {
    const adapter = this.loaded.get(providerId);
    if (!adapter) {
      throw new Error(`Payment adapter "${providerId}" has not been loaded yet — call load() first.`);
    }
    return adapter;
  }

  /** Test hook: clear cached instances so the next load() re-constructs and re-initializes. */
  reset(): void {
    this.loaded.clear();
  }
}
