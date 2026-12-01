// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, afterEach } from "vitest";
import type { PaymentSettings } from "@prisma/client";
import { isPracticeSale, usePaymentSettings } from "../../src/payments/index.js";

const settings = (provider: string, guestProvider: string) => ({ provider, guestProvider }) as PaymentSettings;

describe("isPracticeSale", () => {
  afterEach(() => usePaymentSettings(null));

  it("treats the mock card providers as practice whatever is connected", () => {
    usePaymentSettings(settings("STRIPE_TERMINAL", "STRIPE"));
    expect(isPracticeSale("MOCK")).toBe(true);
    expect(isPracticeSale("WEB_WALLET")).toBe(true);
  });

  it("treats real processors as real even in practice mode", () => {
    usePaymentSettings(settings("MOCK", "MOCK"));
    expect(isPracticeSale("STRIPE_TERMINAL")).toBe(false);
    expect(isPracticeSale("SQUARE_TERMINAL")).toBe(false);
    expect(isPracticeSale("STRIPE_GUEST_CHECKOUT")).toBe(false);
  });

  it("treats cash as practice only while neither staff nor guest processor is connected", () => {
    usePaymentSettings(settings("MOCK", "MOCK"));
    expect(isPracticeSale("CASH")).toBe(true);
    usePaymentSettings(settings("SQUARE_TERMINAL", "MOCK"));
    expect(isPracticeSale("CASH")).toBe(false);
    usePaymentSettings(settings("MOCK", "STRIPE"));
    expect(isPracticeSale("CASH")).toBe(false);
  });
});
