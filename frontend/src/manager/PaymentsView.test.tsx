// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PaymentsView } from "./PaymentsView";
import { api } from "../lib/api";
import type { PaymentSettings } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    getPaymentSettings: vi.fn(),
    updatePaymentSettings: vi.fn(),
    listStripeReaders: vi.fn(),
    getSquareSetup: vi.fn(),
    createSquareDeviceCode: vi.fn(),
  },
}));

const creds = { staffUsername: "owner", staffPassword: "pw" };

function settings(overrides: Partial<PaymentSettings> = {}): PaymentSettings {
  return {
    source: "settings",
    provider: "MOCK",
    guestProvider: "MOCK",
    stripe: { secretKeySet: false, secretKeyHint: null, mode: null, publishableKey: null, readerId: null },
    square: { accessTokenSet: false, accessTokenHint: null, environment: "production", locationId: null, deviceId: null },
    ...overrides,
  };
}

/** Pastes rather than types: one input event instead of one per key, so these long multi-sign-in flows stay fast on a slow CI runner. */
// A whole multi-sign-in flow in one test: locally under a second, but the
// shared CI runner has been ~30x slower under load (run 248 timed out at
// the 20 s default). A real hang still fails.
const LONG_FLOW_TIMEOUT_MS = 60_000;

async function fill(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.click(field);
  await user.paste(text);
}

async function confirm(user: ReturnType<typeof userEvent.setup>) {
  await fill(user, screen.getByLabelText("Username"), creds.staffUsername);
  await fill(user, screen.getByLabelText("Password"), creds.staffPassword);
  await user.click(screen.getByRole("button", { name: "Confirm" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getPaymentSettings).mockResolvedValue(settings());
});

describe("PaymentsView", () => {
  it("shows practice mode until a processor is connected", async () => {
    render(<PaymentsView />);
    expect(await screen.findByTestId("payments-status")).toHaveTextContent("Practice mode");
  });

  it("connects Stripe: save the key, pick a reader, start taking cards", async () => {
    const withKey = settings({ stripe: { secretKeySet: true, secretKeyHint: "…1234", mode: "live", publishableKey: null, readerId: null } });
    const withReader = settings({ stripe: { ...withKey.stripe, readerId: "tmr_1" } });
    vi.mocked(api.updatePaymentSettings)
      .mockResolvedValueOnce(withKey)
      .mockResolvedValueOnce(withReader)
      .mockResolvedValueOnce({ ...withReader, provider: "STRIPE_TERMINAL" });
    vi.mocked(api.listStripeReaders).mockResolvedValue([{ id: "tmr_1", label: "Bar", deviceType: "bbpos_wisepos_e", status: "online", locationId: "tml_1" }]);
    const user = userEvent.setup();
    render(<PaymentsView />);

    await user.click(await screen.findByTestId("payments-processor-stripe"));
    expect(screen.getByTestId("payments-use-stripe")).toBeDisabled();
    await fill(user, screen.getByTestId("payments-stripe-secret"), "sk_live_not_a_real_key");
    await user.click(screen.getByTestId("payments-stripe-save-secret"));
    await confirm(user);
    await waitFor(() => expect(api.updatePaymentSettings).toHaveBeenCalledWith({ stripeSecretKey: "sk_live_not_a_real_key" }, creds));
    expect(screen.getByTestId("payments-stripe-secret")).toHaveValue("");

    await user.click(screen.getByTestId("payments-stripe-find-readers"));
    await confirm(user);
    await user.click(await screen.findByRole("button", { name: "Use this reader" }));
    await confirm(user);
    await waitFor(() => expect(api.updatePaymentSettings).toHaveBeenCalledWith({ stripeReaderId: "tmr_1" }, creds));

    await user.click(screen.getByTestId("payments-use-stripe"));
    await confirm(user);
    await waitFor(() => expect(screen.getByTestId("payments-status")).toHaveTextContent("Stripe"));
    expect(api.updatePaymentSettings).toHaveBeenLastCalledWith({ provider: "STRIPE_TERMINAL" }, creds);
  }, LONG_FLOW_TIMEOUT_MS);

  it("shows a processor's error, like a rejected key", async () => {
    vi.mocked(api.getPaymentSettings).mockResolvedValue(
      settings({ stripe: { secretKeySet: true, secretKeyHint: "…1234", mode: "live", publishableKey: null, readerId: null } })
    );
    vi.mocked(api.listStripeReaders).mockRejectedValue(new Error("Stripe didn't accept the saved key."));
    const user = userEvent.setup();
    render(<PaymentsView />);
    await user.click(await screen.findByTestId("payments-processor-stripe"));
    await user.click(screen.getByTestId("payments-stripe-find-readers"));
    await confirm(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("didn't accept the saved key");
  });

  it("pairs a Square Terminal with a code to type on it", async () => {
    vi.mocked(api.getPaymentSettings).mockResolvedValue(
      settings({ square: { accessTokenSet: true, accessTokenHint: "…abcd", environment: "production", locationId: null, deviceId: null } })
    );
    vi.mocked(api.getSquareSetup).mockResolvedValue({ locations: [{ id: "L1", name: "Taproom" }], devices: [] });
    vi.mocked(api.createSquareDeviceCode).mockResolvedValue({ code: "ABCDEF", pairBy: null });
    const user = userEvent.setup();
    render(<PaymentsView />);

    await user.click(await screen.findByTestId("payments-processor-square"));
    await user.click(screen.getByTestId("payments-square-find"));
    await confirm(user);
    await user.click(await screen.findByTestId("payments-square-pair"));
    await confirm(user);
    expect(await screen.findByTestId("payments-square-code")).toHaveTextContent("ABCDEF");
    expect(api.createSquareDeviceCode).toHaveBeenCalledWith("L1", creds);
  });
});
