// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OperationsView } from "./OperationsView";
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

describe("OperationsView Operating Mode", () => {
  it("shows the current state of each toggle", () => {
    useStore.setState({ featureFlags: flags({ tableServiceEnabled: false }) });
    render(<OperationsView />);
    expect(screen.getByTestId("feature-flag-tableServiceEnabled")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("feature-flag-atTableOrderingEnabled")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("kitchen-ticket-mode-TABLET")).toHaveAttribute("aria-pressed", "true");
  });

  it("requires a manager login before toggling a feature flag", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ tableServiceEnabled: false }));
    const user = userEvent.setup();
    render(<OperationsView />);

    await user.click(screen.getByTestId("feature-flag-tableServiceEnabled"));
    expect(api.updateFeatureFlags).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { tableServiceEnabled: false },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("switches to just tabs through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ floorPlanEnabled: false }));
    const user = userEvent.setup();
    render(<OperationsView />);
    expect(screen.getByTestId("tab-mode-tables")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("tab-mode-tabs"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { floorPlanEnabled: false },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
    await waitFor(() => expect(screen.getByTestId("tab-mode-tabs")).toHaveAttribute("aria-pressed", "true"));
  });

  it("changes the kitchen ticket mode through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ kitchenTicketMode: "PRINTER" }));
    const user = userEvent.setup();
    render(<OperationsView />);

    await user.click(screen.getByTestId("kitchen-ticket-mode-PRINTER"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { kitchenTicketMode: "PRINTER" },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("saves the kitchen printer IP through the step-up modal", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ kitchenPrinterIp: "192.168.1.50" }));
    const user = userEvent.setup();
    render(<OperationsView />);

    await user.type(screen.getByTestId("kitchen-printer-ip-input"), "192.168.1.50");
    await user.click(screen.getByTestId("kitchen-printer-ip-save"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { kitchenPrinterIp: "192.168.1.50" },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("shows a loading state before feature flags have loaded", () => {
    useStore.setState({ featureFlags: null });
    render(<OperationsView />);
    expect(screen.queryByText("Operating Mode")).not.toBeInTheDocument();
  });
});

describe("OperationsView Pour Sizes", () => {
  it("shows the current state of each pour-size toggle, with no toggle for full pour", () => {
    useStore.setState({ featureFlags: flags({ halfPoursEnabled: false }) });
    render(<OperationsView />);
    expect(screen.getByTestId("feature-flag-halfPoursEnabled")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("feature-flag-flightsEnabled")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("feature-flag-crowlersEnabled")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("feature-flag-growlersEnabled")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("feature-flag-quarterPoursEnabled")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("feature-flag-fullPourEnabled")).not.toBeInTheDocument();
  });

  it("requires a manager login before toggling a pour-size flag", async () => {
    vi.mocked(api.updateFeatureFlags).mockResolvedValue(flags({ growlersEnabled: false }));
    const user = userEvent.setup();
    render(<OperationsView />);

    await user.click(screen.getByTestId("feature-flag-growlersEnabled"));
    expect(api.updateFeatureFlags).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateFeatureFlags).toHaveBeenCalledWith(
        { growlersEnabled: false },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });
});
