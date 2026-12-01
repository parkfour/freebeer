// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import type React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { GuestCheckoutModal } from "./GuestCheckoutModal";
import { useGuestStore } from "../store/useGuestStore";
import { guestApi } from "../lib/guestApi";
import type { Tab } from "../types";

function renderModal() {
  return render(
    <MemoryRouter initialEntries={["/table/test-qr-token"]}>
      <Routes>
        <Route path="/table/:qrToken" element={<GuestCheckoutModal />} />
      </Routes>
    </MemoryRouter>
  );
}

vi.mock("../lib/guestApi", () => ({
  guestApi: { startCheckout: vi.fn(), finalizeCheckout: vi.fn() },
}));

// Stripe's SDK is mocked at its boundary so the component's own logic
// (confirm, decline handling, the finalize retry loop) runs for real.
const confirmPayment = vi.hoisted(() => vi.fn());
vi.mock("@stripe/stripe-js", () => ({ loadStripe: vi.fn(() => Promise.resolve({})) }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => children,
  PaymentElement: () => null,
  useStripe: () => ({ confirmPayment }),
  useElements: () => ({}),
}));

function makeTab(): Tab {
  return {
    id: "tab-1",
    tabName: "Guest Tab",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    guestOrderRequests: [],
    orderItems: [
      {
        id: "oi-1",
        tabId: "tab-1",
        variantId: "v-1",
        price: "10.00",
        volumeOzDeducted: 16,
        createdAt: new Date().toISOString(),
        variant: {
          id: "v-1",
          itemId: "item-1",
          name: "16oz Pint",
          price: "10.00",
          volumeOz: 16,
          associatedTapId: null,
          item: {
            id: "item-1",
            name: "Test Item",
            category: "DRAFT",
            active: true,
            taxCategoryId: "tax-1",
            taxCategory: { id: "tax-1", name: "Standard", taxes: [{ id: "tax-8", name: "Sales tax", kind: "PERCENT" as const, amount: "8", compound: false, sortOrder: 0, active: true }], isDefault: true },
            variants: [],
          },
        },
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useGuestStore.setState({
    checkoutOpen: true,
    tab: makeTab(),
    tipSelection: null,
  });
});

describe("GuestCheckoutModal tip selection", () => {
  it("defaults to an 18% tip and shows the computed total", () => {
    renderModal();

    expect(screen.getByTestId("guest-checkout-subtotal")).toHaveTextContent("$10.00");
    expect(screen.getByTestId("guest-checkout-tax-line")).toHaveTextContent("$0.80");
    expect(screen.getByTestId("guest-checkout-tip")).toHaveTextContent("$1.80");
    expect(screen.getByTestId("guest-checkout-total")).toHaveTextContent("$12.60");
    expect(screen.getByTestId("tip-18")).toHaveAttribute("aria-pressed", "true");
  });

  it("switches to 20% and 25% tip presets and recomputes the total", async () => {
    const user = userEvent.setup();
    renderModal();

    await user.click(screen.getByTestId("tip-20"));
    expect(screen.getByTestId("guest-checkout-tip")).toHaveTextContent("$2.00");
    expect(screen.getByTestId("tip-20")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("tip-18")).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByTestId("tip-25"));
    expect(screen.getByTestId("guest-checkout-tip")).toHaveTextContent("$2.50");
  });

  it("accepts a custom tip amount", async () => {
    const user = userEvent.setup();
    renderModal();

    const customInput = screen.getByTestId("tip-custom-input");
    await user.type(customInput, "5");

    expect(screen.getByTestId("guest-checkout-tip")).toHaveTextContent("$5.00");
    expect(screen.getByTestId("guest-checkout-total")).toHaveTextContent("$15.80");
    expect(screen.getByTestId("tip-18")).toHaveAttribute("aria-pressed", "false");
  });

  it("submits the selected tip on checkout", async () => {
    vi.mocked(guestApi.startCheckout).mockResolvedValue({
      mock: true,
      tab: { ...makeTab(), status: "PAID" },
      chargeId: "wallet_ch_1",
      tip: 2,
      subtotal: 10,
      tax: 0.8,
    });
    const user = userEvent.setup();
    renderModal();

    await user.click(screen.getByTestId("tip-20"));
    await user.click(screen.getByText(/Pay \$/));

    expect(guestApi.startCheckout).toHaveBeenCalledWith("tab-1", { type: "percent", percent: 20 });
  });
});

describe("GuestCheckoutModal bottle/can deposit", () => {
  it("shows a Deposit line for a CAN_BOTTLE item only when the venue has deposits enabled", () => {
    const tab = makeTab();
    tab.orderItems.push({
      id: "oi-2",
      tabId: "tab-1",
      variantId: "v-can",
      price: "6.00",
      volumeOzDeducted: 0,
      createdAt: new Date().toISOString(),
      variant: {
        id: "v-can",
        itemId: "item-can",
        name: "12oz Can",
        price: "6.00",
        volumeOz: 12,
        associatedTapId: null,
        item: {
          id: "item-can",
          name: "Test Can",
          category: "CAN_BOTTLE",
          active: true,
          taxCategoryId: "tax-1",
          taxCategory: { id: "tax-1", name: "Standard", taxes: [{ id: "tax-0", name: "Sales tax", kind: "PERCENT" as const, amount: "0", compound: false, sortOrder: 0, active: true }], isDefault: true },
          variants: [],
        },
      },
    });
    useGuestStore.setState({
      tab,
      featureFlags: {
        id: "global",
        tableServiceEnabled: true,
        floorPlanEnabled: true,
        atTableOrderingEnabled: true,
        kitchenEnabled: true,
        kitchenTicketMode: "TABLET",
        kitchenPrinterIp: null,
        flightsEnabled: true,
        crowlersEnabled: true,
        growlersEnabled: true,
        halfPoursEnabled: true,
        quarterPoursEnabled: true,
        tabOpenPolicy: "NAME_ONLY",
        tabOpenPreauthAmount: "50.00",
        kioskCheckoutEnabled: true,
        tipTierLowPercent: 18,
        tipTierMediumPercent: 20,
        tipTierHighPercent: 25,
        signatureRetentionDays: 90,
        bottleDepositEnabled: true,
        bottleDepositAmount: "0.10",
        updatedAt: new Date().toISOString(),
      },
    });

    renderModal();

    // Pint 10.00 @ 8% = 0.80 tax; can 6.00 @ 0% = 0 tax; deposit 0.10 (can only).
    expect(screen.getByTestId("guest-checkout-subtotal")).toHaveTextContent("$16.00");
    expect(screen.getByTestId("guest-checkout-tax-line")).toHaveTextContent("$0.80");
    expect(screen.getByTestId("guest-checkout-deposit")).toHaveTextContent("$0.10");
  });

  it("omits the Deposit line when the venue has bottle deposits disabled (the default)", () => {
    renderModal();
    expect(screen.queryByTestId("guest-checkout-deposit")).not.toBeInTheDocument();
  });
});

describe("GuestCheckoutModal with a real card processor (Stripe)", () => {
  const stripeStart = { mock: false as const, publishableKey: "pk_test_x", clientSecret: "pi_secret", transactionId: "txn-1" };

  async function reachCardStep() {
    vi.mocked(guestApi.startCheckout).mockResolvedValue(stripeStart as never);
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByText(/Pay \$/));
    await screen.findByTestId("stripe-checkout-step");
    return user;
  }

  it("confirms the card in-page, finalizes, and shows success", async () => {
    confirmPayment.mockResolvedValue({});
    vi.mocked(guestApi.finalizeCheckout).mockResolvedValue({ stillProcessing: false, tab: { ...makeTab(), status: "PAID" } } as never);
    const user = await reachCardStep();

    await user.click(screen.getByTestId("stripe-confirm-button"));

    expect(await screen.findByText("You're all set!")).toBeInTheDocument();
    expect(guestApi.finalizeCheckout).toHaveBeenCalledWith("tab-1", "txn-1");
    const { confirmParams, redirect } = confirmPayment.mock.calls[0][0];
    expect(redirect).toBe("if_required");
    expect(confirmParams.return_url).toContain("/table/test-qr-token/checkout-complete?tabId=tab-1&transactionId=txn-1");
    expect(useGuestStore.getState().tab?.status).toBe("PAID");
  });

  it("shows the card's decline message and never finalizes", async () => {
    confirmPayment.mockResolvedValue({ error: { message: "Your card was declined." } });
    const user = await reachCardStep();

    await user.click(screen.getByTestId("stripe-confirm-button"));

    expect(await screen.findByText("Your card was declined.")).toBeInTheDocument();
    expect(guestApi.finalizeCheckout).not.toHaveBeenCalled();
    expect(screen.getByTestId("stripe-confirm-button")).toBeEnabled();
  });

  it("retries finalize while the payment is processing, then tells the guest to check back", async () => {
    confirmPayment.mockResolvedValue({});
    vi.mocked(guestApi.finalizeCheckout).mockResolvedValue({ stillProcessing: true } as never);
    const user = await reachCardStep();

    await user.click(screen.getByTestId("stripe-confirm-button"));

    expect(await screen.findByText(/still processing/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(guestApi.finalizeCheckout).toHaveBeenCalledTimes(3);
  }, 10000);

  it("shows the server's error if checkout can't start", async () => {
    vi.mocked(guestApi.startCheckout).mockRejectedValue(new Error("This tab is no longer open."));
    const user = userEvent.setup();
    renderModal();

    await user.click(screen.getByText(/Pay \$/));

    expect(await screen.findByText("This tab is no longer open.")).toBeInTheDocument();
  });

  it("closing mid-checkout clears the card step for next time", async () => {
    const user = await reachCardStep();
    await user.click(screen.getByLabelText("Close"));
    await waitFor(() => expect(useGuestStore.getState().checkoutOpen).toBe(false));
  });
});
