// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckoutKiosk } from "./CheckoutKiosk";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import * as terminalSettings from "../lib/terminalSettings";
import type { Tab, VenueFeatureFlags } from "../types";

vi.mock("../lib/api", () => ({
  api: { checkoutTab: vi.fn(), submitSignature: vi.fn() },
}));

vi.mock("../lib/terminalSettings", async () => {
  const actual = await vi.importActual<typeof terminalSettings>("../lib/terminalSettings");
  return { ...actual, getTerminalSettings: vi.fn() };
});

function makeFlags(overrides: Partial<VenueFeatureFlags> = {}): VenueFeatureFlags {
  return {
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
    bottleDepositEnabled: false,
    bottleDepositAmount: "0.10",
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function makeTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    orderItems: [],
    ...overrides,
  };
}

const fakeCtx = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), clearRect: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue({ touchCapable: true, pin: "4242" });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(fakeCtx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,ZmFrZQ==");
  useStore.setState({ kioskCheckout: null, featureFlags: makeFlags(), tabs: [] });
});

function sign(user: ReturnType<typeof userEvent.setup>) {
  const canvas = screen.getByTestId("kiosk-signature-canvas");
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10 });
  fireEvent.pointerMove(canvas, { clientX: 20, clientY: 20 });
  fireEvent.pointerUp(canvas);
  return user.click(screen.getByTestId("kiosk-signature-confirm"));
}

describe("CheckoutKiosk", () => {
  it("renders nothing when no kiosk session is active", () => {
    render(<CheckoutKiosk />);
    expect(screen.queryByRole("dialog", { name: "Checkout" })).not.toBeInTheDocument();
  });

  it("shows the total and owner-configured tip tiers", () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 } });
    render(<CheckoutKiosk />);
    expect(screen.getByTestId("kiosk-total")).toHaveTextContent("$20.00");
    expect(screen.getByTestId("kiosk-tip-low")).toHaveTextContent("18%");
    expect(screen.getByTestId("kiosk-tip-medium")).toHaveTextContent("20%");
    expect(screen.getByTestId("kiosk-tip-high")).toHaveTextContent("25%");
  });

  it("computes tip-tier amounts against the pre-tax subtotal, not the tax-inclusive total (avoids tipping on tax)", () => {
    // subtotal $18.00, tax $2.00 -> chargeableTotal $20.00. 18% of the
    // SUBTOTAL is $3.24 - if this were computed against chargeableTotal
    // instead it would wrongly be $3.60.
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 18 } });
    render(<CheckoutKiosk />);
    expect(screen.getByTestId("kiosk-total")).toHaveTextContent("$20.00");
    expect(screen.getByTestId("kiosk-tip-low")).toHaveTextContent("$3.24");
  });

  it("picking a tip tier, then signing and confirming, checks out and uploads the signature", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 }, tabs: [makeTab()] });
    const paidTab = makeTab({ status: "PAID" });
    vi.mocked(api.checkoutTab).mockResolvedValue({ tab: paidTab, chargeId: "mock_pi_1", tip: 3.6 });
    vi.mocked(api.submitSignature).mockResolvedValue({ id: "sig-1", createdAt: new Date().toISOString() });
    const user = userEvent.setup();
    render(<CheckoutKiosk />);

    await user.click(screen.getByTestId("kiosk-tip-low")); // 18% of $20 = $3.60

    expect(screen.getByTestId("kiosk-signature-confirm")).toBeDisabled();
    await sign(user);

    await waitFor(() => expect(api.checkoutTab).toHaveBeenCalledWith("tab-1", 3.6));
    await waitFor(() => expect(api.submitSignature).toHaveBeenCalledWith("tab-1", "ZmFrZQ=="));
    await waitFor(() => expect(screen.getByTestId("kiosk-result-message")).toHaveTextContent("Thank you!"));
    expect(screen.getByTestId("kiosk-result-message")).toHaveTextContent("$23.60");
    expect(useStore.getState().tabs.find((t) => t.id === "tab-1")?.status).toBe("PAID");
  });

  it("No Tip checks out with tip $0", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 }, tabs: [makeTab()] });
    vi.mocked(api.checkoutTab).mockResolvedValue({ tab: makeTab({ status: "PAID" }), chargeId: "mock_pi_1", tip: 0 });
    vi.mocked(api.submitSignature).mockResolvedValue({ id: "sig-1", createdAt: new Date().toISOString() });
    const user = userEvent.setup();
    render(<CheckoutKiosk />);

    await user.click(screen.getByTestId("kiosk-tip-none"));
    await sign(user);

    await waitFor(() => expect(api.checkoutTab).toHaveBeenCalledWith("tab-1", 0));
  });

  it("Other Amount lets the customer type a custom tip", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 }, tabs: [makeTab()] });
    vi.mocked(api.checkoutTab).mockResolvedValue({ tab: makeTab({ status: "PAID" }), chargeId: "mock_pi_1", tip: 5 });
    vi.mocked(api.submitSignature).mockResolvedValue({ id: "sig-1", createdAt: new Date().toISOString() });
    const user = userEvent.setup();
    render(<CheckoutKiosk />);

    await user.type(screen.getByTestId("kiosk-tip-other-input"), "5");
    await user.click(screen.getByTestId("kiosk-tip-other-continue"));
    await sign(user);

    await waitFor(() => expect(api.checkoutTab).toHaveBeenCalledWith("tab-1", 5));
  });

  it("Cancel from the tip step ends the session without any checkout call", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 }, tabs: [makeTab()] });
    const user = userEvent.setup();
    render(<CheckoutKiosk />);

    await user.click(screen.getByTestId("kiosk-cancel"));

    expect(screen.getByTestId("kiosk-result-message")).toHaveTextContent("Canceled");
    expect(api.checkoutTab).not.toHaveBeenCalled();
  });

  it("Cancel from the signature step also skips checkout", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 }, tabs: [makeTab()] });
    const user = userEvent.setup();
    render(<CheckoutKiosk />);

    await user.click(screen.getByTestId("kiosk-tip-none"));
    await user.click(screen.getByTestId("kiosk-cancel"));

    expect(screen.getByTestId("kiosk-result-message")).toHaveTextContent("Canceled");
    expect(api.checkoutTab).not.toHaveBeenCalled();
  });

  it("shows a failure message (and leaves the tab unpaid) when checkout itself fails", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 }, tabs: [makeTab()] });
    vi.mocked(api.checkoutTab).mockRejectedValue(new Error("Card declined."));
    const user = userEvent.setup();
    render(<CheckoutKiosk />);

    await user.click(screen.getByTestId("kiosk-tip-none"));
    await sign(user);

    await waitFor(() => expect(screen.getByTestId("kiosk-result-message")).toHaveTextContent("Card declined."));
    expect(useStore.getState().tabs.find((t) => t.id === "tab-1")?.status).toBe("OPEN");
  });

  it("Clear erases the signature and disables Confirm again", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 } });
    const user = userEvent.setup();
    render(<CheckoutKiosk />);
    await user.click(screen.getByTestId("kiosk-tip-none"));

    const canvas = screen.getByTestId("kiosk-signature-canvas");
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10 });
    expect(screen.getByTestId("kiosk-signature-confirm")).toBeEnabled();

    await user.click(screen.getByTestId("kiosk-signature-clear"));
    expect(screen.getByTestId("kiosk-signature-confirm")).toBeDisabled();
  });

  it("the PIN pad rejects a wrong PIN and accepts the right one, closing the kiosk", async () => {
    useStore.setState({ kioskCheckout: { tabId: "tab-1", chargeableTotal: 20, subtotal: 20 }, tabs: [makeTab()] });
    vi.mocked(api.checkoutTab).mockResolvedValue({ tab: makeTab({ status: "PAID" }), chargeId: "mock_pi_1", tip: 0 });
    vi.mocked(api.submitSignature).mockResolvedValue({ id: "sig-1", createdAt: new Date().toISOString() });
    const user = userEvent.setup();
    render(<CheckoutKiosk />);
    await user.click(screen.getByTestId("kiosk-tip-none"));
    await sign(user);
    await waitFor(() => expect(screen.getByTestId("kiosk-result-message")).toHaveTextContent("Thank you!"));

    for (const digit of ["9", "9", "9", "9"]) await user.click(screen.getByTestId(`kiosk-pin-${digit}`));
    expect(screen.getByRole("alert")).toHaveTextContent("Incorrect PIN.");
    expect(useStore.getState().kioskCheckout).not.toBeNull();

    for (const digit of ["4", "2", "4", "2"]) await user.click(screen.getByTestId(`kiosk-pin-${digit}`));
    await waitFor(() => expect(useStore.getState().kioskCheckout).toBeNull());
  });
});
