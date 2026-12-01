// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi } from "vitest";
import { PaymentRegistry, UnknownProviderError } from "../../src/payments/PaymentRegistry.js";
import type { PaymentAdapter } from "../../src/payments/PaymentAdapter.js";

function makeFakeAdapter(): PaymentAdapter & { initializeCalls: Record<string, unknown>[] } {
  const initializeCalls: Record<string, unknown>[] = [];
  return {
    initializeCalls,
    initialize: vi.fn(async (config) => {
      initializeCalls.push(config);
    }),
    preAuthorize: vi.fn(),
    capture: vi.fn(),
    refund: vi.fn(),
    adjustTip: vi.fn(),
    getStatus: vi.fn(async () => ({ online: true })),
  } as unknown as PaymentAdapter & { initializeCalls: Record<string, unknown>[] };
}

describe("PaymentRegistry", () => {
  it("loads a registered adapter, initializing it with the given config", async () => {
    const registry = new PaymentRegistry();
    const fake = makeFakeAdapter();
    registry.register("TEST_PROVIDER", () => fake);

    const loaded = await registry.load("TEST_PROVIDER", { apiKey: "abc" });

    expect(loaded).toBe(fake);
    expect(fake.initializeCalls).toEqual([{ apiKey: "abc" }]);
  });

  it("reuses the same adapter instance across repeated loads instead of re-initializing", async () => {
    const registry = new PaymentRegistry();
    const fake = makeFakeAdapter();
    registry.register("TEST_PROVIDER", () => fake);

    await registry.load("TEST_PROVIDER", { apiKey: "abc" });
    await registry.load("TEST_PROVIDER", { apiKey: "abc" });

    expect(fake.initializeCalls).toHaveLength(1);
  });

  it("throws UnknownProviderError for a provider id nothing registered", async () => {
    const registry = new PaymentRegistry();
    await expect(registry.load("NOPE", {})).rejects.toThrow(UnknownProviderError);
  });

  it("get() returns an already-loaded adapter without needing config again", async () => {
    const registry = new PaymentRegistry();
    const fake = makeFakeAdapter();
    registry.register("TEST_PROVIDER", () => fake);
    await registry.load("TEST_PROVIDER", { apiKey: "abc" });

    expect(registry.get("TEST_PROVIDER")).toBe(fake);
  });

  it("get() throws for a provider that hasn't been loaded yet", () => {
    const registry = new PaymentRegistry();
    registry.register("TEST_PROVIDER", () => makeFakeAdapter());
    expect(() => registry.get("TEST_PROVIDER")).toThrow(/not been loaded/i);
  });

  it("lists the registered provider ids", () => {
    const registry = new PaymentRegistry();
    registry.register("A", () => makeFakeAdapter());
    registry.register("B", () => makeFakeAdapter());
    expect(registry.registeredProviderIds().sort()).toEqual(["A", "B"]);
  });
});
