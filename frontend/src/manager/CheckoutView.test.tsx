// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckoutView } from "./CheckoutView";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { VenueFeatureFlags } from "../types";

vi.mock("../lib/api", () => ({
  api: { updateFeatureFlags: vi.fn() },
}));

function flags(overrides: Partial<VenueFeatureFlags> = {}): VenueFeatureFlags {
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags());
  useStore.setState({ featureFlags: flags() });
});

describe("CheckoutView Tab opening", () => {
  it("shows the current policy, and hides the preauth amount input for NAME_ONLY", () => {
    useStore.setState({ featureFlags: flags({ tabOpenPolicy: "NAME_ONLY" }) });
    render(<CheckoutView />);
    expect(screen.getByTestId("tab-open-policy-NAME_ONLY")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("tab-open-preauth-amount-input")).not.toBeInTheDocument();
  });

  it("shows the preauth amount input only for CARD_PREAUTH", () => {
    useStore.setState({ featureFlags: flags({ tabOpenPolicy: "CARD_PREAUTH", tabOpenPreauthAmount: "75.00" }) });
    render(<CheckoutView />);
    expect(screen.getByTestId("tab-open-policy-CARD_PREAUTH")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("tab-open-preauth-amount-input")).toHaveValue(75);
  });

  it("changes the tab opening policy through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ tabOpenPolicy: "CARD_FOR_ID" }));
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.click(screen.getByTestId("tab-open-policy-CARD_FOR_ID"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { tabOpenPolicy: "CARD_FOR_ID" },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("saves the preauth hold amount through the step-up modal", async () => {
    useStore.setState({ featureFlags: flags({ tabOpenPolicy: "CARD_PREAUTH" }) });
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ tabOpenPolicy: "CARD_PREAUTH", tabOpenPreauthAmount: "100.00" }));
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.clear(screen.getByTestId("tab-open-preauth-amount-input"));
    await user.type(screen.getByTestId("tab-open-preauth-amount-input"), "100");
    await user.click(screen.getByTestId("tab-open-preauth-amount-save"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { tabOpenPreauthAmount: 100 },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });
});

describe("CheckoutView Checkout Kiosk", () => {
  it("shows the current kiosk toggle state and tip tier/retention values", () => {
    useStore.setState({ featureFlags: flags({ kioskCheckoutEnabled: false, tipTierLowPercent: 15, tipTierMediumPercent: 18, tipTierHighPercent: 22, signatureRetentionDays: 30 }) });
    render(<CheckoutView />);
    expect(screen.getByTestId("feature-flag-kioskCheckoutEnabled")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("tip-tier-low-input")).toHaveValue(15);
    expect(screen.getByTestId("tip-tier-medium-input")).toHaveValue(18);
    expect(screen.getByTestId("tip-tier-high-input")).toHaveValue(22);
    expect(screen.getByTestId("signature-retention-days-input")).toHaveValue(30);
  });

  it("toggles the kiosk on/off through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ kioskCheckoutEnabled: false }));
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.click(screen.getByTestId("feature-flag-kioskCheckoutEnabled"));
    expect(api.updateFeatureFlags).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { kioskCheckoutEnabled: false },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("saves the tip tier percentages through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ tipTierLowPercent: 15, tipTierMediumPercent: 18, tipTierHighPercent: 22 }));
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.clear(screen.getByTestId("tip-tier-low-input"));
    await user.type(screen.getByTestId("tip-tier-low-input"), "15");
    await user.clear(screen.getByTestId("tip-tier-medium-input"));
    await user.type(screen.getByTestId("tip-tier-medium-input"), "18");
    await user.clear(screen.getByTestId("tip-tier-high-input"));
    await user.type(screen.getByTestId("tip-tier-high-input"), "22");
    await user.click(screen.getByTestId("tip-tiers-save"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { tipTierLowPercent: 15, tipTierMediumPercent: 18, tipTierHighPercent: 22 },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("does not save tip tiers when a percentage is out of range", async () => {
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.clear(screen.getByTestId("tip-tier-low-input"));
    await user.type(screen.getByTestId("tip-tier-low-input"), "150");
    await user.click(screen.getByTestId("tip-tiers-save"));

    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    expect(api.updateFeatureFlags).not.toHaveBeenCalled();
  });

  it("saves the signature retention days through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ signatureRetentionDays: 30 }));
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.clear(screen.getByTestId("signature-retention-days-input"));
    await user.type(screen.getByTestId("signature-retention-days-input"), "30");
    await user.click(screen.getByTestId("signature-retention-days-save"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { signatureRetentionDays: 30 },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("does not save signature retention days when non-positive", async () => {
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.clear(screen.getByTestId("signature-retention-days-input"));
    await user.type(screen.getByTestId("signature-retention-days-input"), "0");
    await user.click(screen.getByTestId("signature-retention-days-save"));

    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    expect(api.updateFeatureFlags).not.toHaveBeenCalled();
  });
});

describe("CheckoutView Bottle/Can Deposit", () => {
  it("is off by default, and hides the amount input while off", () => {
    render(<CheckoutView />);
    expect(screen.getByTestId("feature-flag-bottleDepositEnabled")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("bottle-deposit-amount-input")).not.toBeInTheDocument();
  });

  it("shows the amount input once enabled", () => {
    useStore.setState({ featureFlags: flags({ bottleDepositEnabled: true, bottleDepositAmount: "0.10" }) });
    render(<CheckoutView />);
    expect(screen.getByTestId("feature-flag-bottleDepositEnabled")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("bottle-deposit-amount-input")).toHaveValue(0.1);
  });

  it("toggles the deposit on through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ bottleDepositEnabled: true }));
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.click(screen.getByTestId("feature-flag-bottleDepositEnabled"));
    expect(api.updateFeatureFlags).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { bottleDepositEnabled: true },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("saves the deposit amount through the step-up modal", async () => {
    useStore.setState({ featureFlags: flags({ bottleDepositEnabled: true }) });
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ bottleDepositEnabled: true, bottleDepositAmount: "0.05" }));
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.clear(screen.getByTestId("bottle-deposit-amount-input"));
    await user.type(screen.getByTestId("bottle-deposit-amount-input"), "0.05");
    await user.click(screen.getByTestId("bottle-deposit-amount-save"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { bottleDepositAmount: 0.05 },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("does not save a non-positive deposit amount", async () => {
    useStore.setState({ featureFlags: flags({ bottleDepositEnabled: true }) });
    const user = userEvent.setup();
    render(<CheckoutView />);

    await user.clear(screen.getByTestId("bottle-deposit-amount-input"));
    await user.type(screen.getByTestId("bottle-deposit-amount-input"), "0");
    await user.click(screen.getByTestId("bottle-deposit-amount-save"));

    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
    expect(api.updateFeatureFlags).not.toHaveBeenCalled();
  });
});
