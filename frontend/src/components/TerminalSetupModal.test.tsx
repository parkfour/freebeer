// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TerminalSetupModal } from "./TerminalSetupModal";
import { api } from "../lib/api";
import * as terminalSettings from "../lib/terminalSettings";

vi.mock("../lib/api", () => ({
  api: { verifyStaffCredentials: vi.fn() },
}));

vi.mock("../lib/terminalSettings", () => ({
  getTerminalSettings: vi.fn(),
  setTerminalSettings: vi.fn(),
  detectTouchCapable: vi.fn(),
}));

async function confirmStepUp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Username"), "manager1");
  await user.type(screen.getByLabelText("Password"), "hunter2");
  await user.click(screen.getByRole("button", { name: "Confirm" }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("TerminalSetupModal", () => {
  it("renders nothing when stored settings agree with detection", () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue({ touchCapable: true, pin: "1234" });
    vi.mocked(terminalSettings.detectTouchCapable).mockReturnValue(true);
    render(<TerminalSetupModal />);
    expect(screen.queryByRole("dialog", { name: "Terminal Setup" })).not.toBeInTheDocument();
  });

  it("prompts on first run (no stored settings), pre-filled from detection", () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue(null);
    vi.mocked(terminalSettings.detectTouchCapable).mockReturnValue(true);
    render(<TerminalSetupModal />);
    expect(screen.getByRole("dialog", { name: "Terminal Setup" })).toBeInTheDocument();
    expect(screen.getByTestId("terminal-setup-touch-yes")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("terminal-setup-pin")).toBeInTheDocument();
  });

  it("prompts when detected touch-capability disagrees with stored", () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue({ touchCapable: false, pin: null });
    vi.mocked(terminalSettings.detectTouchCapable).mockReturnValue(true);
    render(<TerminalSetupModal />);
    expect(screen.getByRole("dialog", { name: "Terminal Setup" })).toBeInTheDocument();
  });

  it("hides the PIN field when touch is set to No", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue(null);
    vi.mocked(terminalSettings.detectTouchCapable).mockReturnValue(false);
    const user = userEvent.setup();
    render(<TerminalSetupModal />);
    expect(screen.queryByTestId("terminal-setup-pin")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("terminal-setup-touch-yes"));
    expect(screen.getByTestId("terminal-setup-pin")).toBeInTheDocument();
    await user.click(screen.getByTestId("terminal-setup-touch-no"));
    expect(screen.queryByTestId("terminal-setup-pin")).not.toBeInTheDocument();
  });

  it("rejects a too-short PIN for a touch-capable terminal before even opening the step-up modal", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue(null);
    vi.mocked(terminalSettings.detectTouchCapable).mockReturnValue(true);
    const user = userEvent.setup();
    render(<TerminalSetupModal />);

    await user.type(screen.getByTestId("terminal-setup-pin"), "12");
    await user.click(screen.getByTestId("terminal-setup-save"));

    expect(screen.getByRole("alert")).toHaveTextContent(/at least 4 digits/);
    expect(screen.queryByLabelText("Username")).not.toBeInTheDocument();
  });

  it("saves touch+PIN through the step-up modal, verifying credentials server-side", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue(null);
    vi.mocked(terminalSettings.detectTouchCapable).mockReturnValue(true);
    vi.mocked(api.verifyStaffCredentials).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<TerminalSetupModal />);

    await user.type(screen.getByTestId("terminal-setup-pin"), "4242");
    await user.click(screen.getByTestId("terminal-setup-save"));
    await confirmStepUp(user);

    await waitFor(() =>
      expect(api.verifyStaffCredentials).toHaveBeenCalledWith({ staffUsername: "manager1", staffPassword: "hunter2" })
    );
    expect(terminalSettings.setTerminalSettings).toHaveBeenCalledWith({ touchCapable: true, pin: "4242" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Terminal Setup" })).not.toBeInTheDocument());
  });

  it("saves non-touch with a null PIN", async () => {
    vi.mocked(terminalSettings.getTerminalSettings).mockReturnValue(null);
    vi.mocked(terminalSettings.detectTouchCapable).mockReturnValue(false);
    vi.mocked(api.verifyStaffCredentials).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<TerminalSetupModal />);

    await user.click(screen.getByTestId("terminal-setup-save"));
    await confirmStepUp(user);

    await waitFor(() => expect(terminalSettings.setTerminalSettings).toHaveBeenCalledWith({ touchCapable: false, pin: null }));
  });
});
