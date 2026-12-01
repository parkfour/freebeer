// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppearanceView } from "./AppearanceView";
import { ThemeProvider } from "../theme/ThemeProvider";
import { api } from "../lib/api";
import type { SystemSettings } from "../types";

vi.mock("../lib/api", () => ({
  api: { getSystemSettings: vi.fn(), updateSystemSettings: vi.fn() },
}));

vi.mock("../lib/socket", () => ({
  SOCKET_EVENTS: { SYSTEM_CONFIG_UPDATED: "system_config_updated" },
  getSocket: () => ({ on: vi.fn(), off: vi.fn() }),
}));

function settings(overrides: Partial<SystemSettings> = {}): SystemSettings {
  return { id: "global", themePreset: "toast-dark", layoutPreset: "toast", updatedAt: new Date().toISOString(), ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.removeAttribute("data-theme");
  vi.mocked(api.getSystemSettings).mockResolvedValue(settings());
  vi.mocked(api.updateSystemSettings).mockResolvedValue(settings());
});

function renderView() {
  return render(
    <ThemeProvider>
      <AppearanceView />
    </ThemeProvider>
  );
}

describe("AppearanceView (Manager Settings -> Appearance)", () => {
  it("marks the currently active theme and layout as selected", async () => {
    renderView();
    await waitFor(() => expect(screen.getByTestId("theme-option-toast-dark")).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByTestId("theme-option-square-light")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("layout-option-toast")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("layout-option-square")).toHaveAttribute("aria-pressed", "false");
  });

  it("requires a manager login (step-up modal) before calling the global settings PATCH for a theme change", async () => {
    const user = userEvent.setup();
    renderView();
    await waitFor(() => expect(screen.getByTestId("theme-option-toast-dark")).toHaveAttribute("aria-pressed", "true"));

    await user.click(screen.getByTestId("theme-option-clover-tactile"));
    expect(api.updateSystemSettings).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateSystemSettings).toHaveBeenCalledWith(
        { themePreset: "clover-tactile" },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("calls the global settings PATCH when a manager confirms a different layout through the step-up modal", async () => {
    const user = userEvent.setup();
    renderView();
    await waitFor(() => expect(screen.getByTestId("layout-option-toast")).toHaveAttribute("aria-pressed", "true"));

    await user.click(screen.getByTestId("layout-option-square"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateSystemSettings).toHaveBeenCalledWith(
        { layoutPreset: "square" },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("shows an error inline in the step-up modal and stays open to retry if the update fails", async () => {
    vi.mocked(api.updateSystemSettings).mockRejectedValue(new Error("Invalid username or password."));
    const user = userEvent.setup();
    renderView();
    await waitFor(() => expect(screen.getByTestId("theme-option-toast-dark")).toHaveAttribute("aria-pressed", "true"));

    await user.click(screen.getByTestId("theme-option-square-light"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Invalid username or password.")).toBeInTheDocument());
    // Still open — staff can correct and resubmit without re-clicking the theme option.
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
  });
});
