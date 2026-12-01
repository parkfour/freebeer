// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CashDrawerSetupModal } from "./CashDrawerSetupModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { CashDrawerConfig, CashDrawerModelPreset } from "../types";

vi.mock("../lib/api", () => ({
  api: { getCashDrawerConfig: vi.fn(), updateCashDrawerConfig: vi.fn(), testKickCashDrawer: vi.fn() },
}));

const presets: CashDrawerModelPreset[] = [
  { modelName: "GENERIC", label: "Generic / Other (standard RJ11)", pin: 0, onMs: 60, offMs: 120 },
  { modelName: "STAR_CD3", label: "Star Micronics CD3-1616", pin: 0, onMs: 50, offMs: 200 },
];

function config(overrides: Partial<CashDrawerConfig> = {}): CashDrawerConfig {
  return { id: "global", printerIp: "192.168.1.90", pulsePin: 0, pulseOnMs: 60, pulseOffMs: 120, modelName: null, configured: false, ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ cashDrawerSetupOpen: true });
  vi.mocked(api.getCashDrawerConfig).mockResolvedValue({ config: config(), presets });
});

describe("CashDrawerSetupModal", () => {
  it("does not render when closed", () => {
    useStore.setState({ cashDrawerSetupOpen: false });
    render(<CashDrawerSetupModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("loads the current config and preset catalog on open", async () => {
    render(<CashDrawerSetupModal />);
    await waitFor(() => expect(api.getCashDrawerConfig).toHaveBeenCalled());
    expect(await screen.findByTestId("cash-drawer-model-select")).toBeInTheDocument();
  });

  it("requires a manager login before saving a selected preset model", async () => {
    vi.mocked(api.updateCashDrawerConfig).mockResolvedValue(config({ modelName: "STAR_CD3", pulsePin: 0, pulseOnMs: 50, pulseOffMs: 200, configured: true }));
    const user = userEvent.setup();
    render(<CashDrawerSetupModal />);
    await screen.findByTestId("cash-drawer-model-select");

    await user.selectOptions(screen.getByTestId("cash-drawer-model-select"), "STAR_CD3");
    await user.click(screen.getByTestId("cash-drawer-save"));
    expect(api.updateCashDrawerConfig).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateCashDrawerConfig).toHaveBeenCalledWith({ modelName: "STAR_CD3" }, { staffUsername: "manager1", staffPassword: "hunter2" })
    );
  });

  it("switching to Manual mode saves pulse fields instead of a model name", async () => {
    vi.mocked(api.updateCashDrawerConfig).mockResolvedValue(config({ pulsePin: 1, pulseOnMs: 40, pulseOffMs: 80, configured: true }));
    const user = userEvent.setup();
    render(<CashDrawerSetupModal />);
    await screen.findByTestId("cash-drawer-model-select");

    await user.click(screen.getByTestId("cash-drawer-mode-manual"));
    await user.clear(screen.getByTestId("cash-drawer-manual-pin"));
    await user.type(screen.getByTestId("cash-drawer-manual-pin"), "1");
    await user.click(screen.getByTestId("cash-drawer-save"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateCashDrawerConfig).toHaveBeenCalledWith(
        { pulsePin: 1, pulseOnMs: 60, pulseOffMs: 120 },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("disables Test Kick until the drawer is configured", async () => {
    render(<CashDrawerSetupModal />);
    await screen.findByTestId("cash-drawer-model-select");
    expect(screen.getByTestId("cash-drawer-test-kick")).toBeDisabled();
  });

  it("runs a test kick through the step-up modal and shows the result", async () => {
    vi.mocked(api.getCashDrawerConfig).mockResolvedValue({ config: config({ configured: true, modelName: "GENERIC" }), presets });
    vi.mocked(api.testKickCashDrawer).mockResolvedValue({ kicked: true });
    const user = userEvent.setup();
    render(<CashDrawerSetupModal />);
    await screen.findByTestId("cash-drawer-model-select");

    await user.click(screen.getByTestId("cash-drawer-test-kick"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Drawer kicked successfully.")).toBeInTheDocument());
  });
});
