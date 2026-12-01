// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import ManagerSettingsApp from "./ManagerSettingsApp";
import { ThemeProvider } from "../theme/ThemeProvider";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { SystemSettings, VenueFeatureFlags } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    getFeatureFlags: vi.fn(),
    getItems: vi.fn(),
    getTables: vi.fn(),
    getSeats: vi.fn(),
    getSystemSettings: vi.fn(),
    updateSystemSettings: vi.fn(),
    getVersion: vi.fn(),
  },
}));

vi.mock("../lib/socket", () => ({
  SOCKET_EVENTS: { SYSTEM_CONFIG_UPDATED: "system_config_updated", FEATURE_FLAGS_UPDATED: "feature_flags_updated" },
  getSocket: () => ({ on: vi.fn(), off: vi.fn() }),
  joinStaffRoom: vi.fn(),
}));

function settings(overrides: Partial<SystemSettings> = {}): SystemSettings {
  return { id: "global", themePreset: "toast-dark", layoutPreset: "toast", updatedAt: new Date().toISOString(), ...overrides };
}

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
  document.documentElement.removeAttribute("data-theme");
  vi.mocked(api.getFeatureFlags).mockResolvedValue(flags());
  vi.mocked(api.getItems).mockResolvedValue([]);
  vi.mocked(api.getTables).mockResolvedValue([]);
  vi.mocked(api.getSeats).mockResolvedValue([]);
  vi.mocked(api.getSystemSettings).mockResolvedValue(settings());
  vi.mocked(api.updateSystemSettings).mockResolvedValue(settings());
  vi.mocked(api.getVersion).mockResolvedValue({ version: "v0.6.0", commit: "a1b2c3d" });
  useStore.setState({ featureFlags: null, items: [], tables: [], seats: [] });
});

function renderPage() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={["/settings"]}>
        <Routes>
          <Route path="/settings" element={<ManagerSettingsApp />} />
          <Route path="/" element={<div data-testid="register-page-stub">Register</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("ManagerSettingsApp", () => {
  it("loads feature flags, items, tables, and seats into the store on mount", async () => {
    renderPage();
    await waitFor(() => expect(useStore.getState().featureFlags).not.toBeNull());
    expect(api.getFeatureFlags).toHaveBeenCalled();
    expect(api.getItems).toHaveBeenCalled();
    expect(api.getTables).toHaveBeenCalled();
    expect(api.getSeats).toHaveBeenCalled();
  });

  it("defaults to the Appearance view", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId("settings-nav-appearance")).toHaveAttribute("aria-current", "true"));
    expect(screen.getByText("Theme (applies to every terminal)")).toBeInTheDocument();
  });

  it("switches views via the nav", async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(useStore.getState().featureFlags).not.toBeNull());

    await user.click(screen.getByTestId("settings-nav-checkout"));

    expect(screen.getByTestId("settings-nav-checkout")).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("heading", { name: "Checkout" })).toBeInTheDocument();
    expect(screen.queryByText("Theme (applies to every terminal)")).not.toBeInTheDocument();
  });

  it("navigates back to the register", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByTestId("settings-back-to-register"));

    expect(screen.getByTestId("register-page-stub")).toBeInTheDocument();
  });

  it("shows the build version and commit at the bottom of the page", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId("settings-build-info")).toHaveTextContent("v0.6.0 · a1b2c3d"));
  });

  it("omits the build-info line when the version endpoint fails, rather than blocking the page", async () => {
    vi.mocked(api.getVersion).mockRejectedValue(new Error("not found"));
    renderPage();
    await waitFor(() => expect(useStore.getState().featureFlags).not.toBeNull());
    expect(screen.queryByTestId("settings-build-info")).not.toBeInTheDocument();
  });
});
