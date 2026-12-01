// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CashDrawerPanel } from "./CashDrawerPanel";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { CashDrawerSession } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    openCashDrawerSession: vi.fn(),
    closeCashDrawerSession: vi.fn(),
    recordCashDrawerDrop: vi.fn(),
    recordCashDrawerPaidIn: vi.fn(),
    recordCashDrawerPaidOut: vi.fn(),
    recordCashDrawerNoSale: vi.fn(),
  },
}));

function session(overrides: Partial<CashDrawerSession> = {}): CashDrawerSession {
  return {
    id: "session-1",
    staffName: "Alex",
    startingFloat: "100.00",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    closedByName: null,
    countedAmount: null,
    expectedAmount: null,
    overShort: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ cashDrawerPanelOpen: true, currentCashDrawerSession: null });
});

describe("CashDrawerPanel", () => {
  it("does not render when closed", () => {
    useStore.setState({ cashDrawerPanelOpen: false });
    render(<CashDrawerPanel />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the open-till form when no session is open", () => {
    render(<CashDrawerPanel />);
    expect(screen.getByTestId("cash-drawer-open-form")).toBeInTheDocument();
  });

  it("opens a till with a starting float, no privilege required", async () => {
    vi.mocked(api.openCashDrawerSession).mockResolvedValue(session());
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-starting-float"), "100");
    await user.click(screen.getByTestId("cash-drawer-open-button"));

    await waitFor(() => expect(api.openCashDrawerSession).toHaveBeenCalledWith(100, undefined));
    expect(useStore.getState().currentCashDrawerSession?.id).toBe("session-1");
  });

  it("shows drop/paid-in/paid-out/no-sale controls once a session is open", () => {
    useStore.setState({ currentCashDrawerSession: session() });
    render(<CashDrawerPanel />);
    expect(screen.getByTestId("cash-drawer-open-session")).toBeInTheDocument();
    expect(screen.getByTestId("cash-drawer-drop-button")).toBeInTheDocument();
    expect(screen.getByTestId("cash-drawer-paid-out-button")).toBeInTheDocument();
  });

  it("records a drop without any privileged credentials", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    vi.mocked(api.recordCashDrawerDrop).mockResolvedValue({} as any);
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-drop-amount"), "30");
    await user.click(screen.getByTestId("cash-drawer-drop-button"));

    await waitFor(() => expect(api.recordCashDrawerDrop).toHaveBeenCalledWith("session-1", 30));
  });

  it("requires a manager login before recording a paid-out", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    vi.mocked(api.recordCashDrawerPaidOut).mockResolvedValue({} as any);
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-paid-out-amount"), "15");
    await user.type(screen.getByTestId("cash-drawer-paid-out-note"), "driver tip");
    await user.click(screen.getByTestId("cash-drawer-paid-out-button"));
    expect(api.recordCashDrawerPaidOut).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.recordCashDrawerPaidOut).toHaveBeenCalledWith("session-1", 15, "driver tip", {
        staffUsername: "manager1",
        staffPassword: "hunter2",
      })
    );
  });

  it("requires a manager login before recording a no-sale, and requires a note", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.click(screen.getByTestId("cash-drawer-no-sale-button"));
    expect(screen.getByText(/Enter a note/)).toBeInTheDocument();
    expect(api.recordCashDrawerNoSale).not.toHaveBeenCalled();
  });

  it("closes the till and shows the resulting over/short", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    vi.mocked(api.closeCashDrawerSession).mockResolvedValue(
      session({ status: "CLOSED", countedAmount: "95.00", expectedAmount: "100.00", overShort: "-5.00" })
    );
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-counted-amount"), "95");
    await user.click(screen.getByTestId("cash-drawer-close-button"));

    await waitFor(() => expect(screen.getByTestId("cash-drawer-over-short")).toHaveTextContent("Short by $5.00"));
    expect(useStore.getState().currentCashDrawerSession).toBeNull();
  });
});

describe("CashDrawerPanel guards", () => {
  it("won't close the till with a blank count (it would record the whole drawer as short)", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.click(screen.getByTestId("cash-drawer-close-button"));

    expect(screen.getByText("Enter a valid counted amount.")).toBeInTheDocument();
    expect(api.closeCashDrawerSession).not.toHaveBeenCalled();
  });

  it("still allows an explicit $0 count", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    vi.mocked(api.closeCashDrawerSession).mockResolvedValue(session({ status: "CLOSED", expectedAmount: "0", countedAmount: "0", overShort: "0" }));
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-counted-amount"), "0");
    await user.click(screen.getByTestId("cash-drawer-close-button"));

    await waitFor(() => expect(api.closeCashDrawerSession).toHaveBeenCalledWith("session-1", 0, undefined));
  });

  it("won't open a till with a blank starting float", async () => {
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.click(screen.getByTestId("cash-drawer-open-button"));

    expect(screen.getByText("Enter a valid starting float.")).toBeInTheDocument();
    expect(api.openCashDrawerSession).not.toHaveBeenCalled();
  });

  it.each([
    ["drop", "cash-drawer-drop-amount", "cash-drawer-drop-button", "Enter a valid drop amount.", "recordCashDrawerDrop"],
    ["paid-in", "cash-drawer-paid-in-amount", "cash-drawer-paid-in-button", "Enter a valid paid-in amount.", "recordCashDrawerPaidIn"],
  ] as const)("rejects a zero %s", async (_label, input, button, message, apiCall) => {
    useStore.setState({ currentCashDrawerSession: session() });
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId(input), "0");
    await user.click(screen.getByTestId(button));

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(api[apiCall]).not.toHaveBeenCalled();
  });

  it("records a paid-in and clears the field", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    vi.mocked(api.recordCashDrawerPaidIn).mockResolvedValue({} as never);
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-paid-in-amount"), "20");
    await user.click(screen.getByTestId("cash-drawer-paid-in-button"));

    await waitFor(() => expect(api.recordCashDrawerPaidIn).toHaveBeenCalledWith("session-1", 20));
    await waitFor(() => expect(screen.getByTestId("cash-drawer-paid-in-amount")).toHaveValue(null));
  });

  it("asks for a reason before a paid-out ever reaches the manager login", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-paid-out-amount"), "15");
    await user.click(screen.getByTestId("cash-drawer-paid-out-button"));

    expect(screen.getByText("Enter a valid amount and a note for a paid-out.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("shows the server's message when a till action fails", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    vi.mocked(api.recordCashDrawerDrop).mockRejectedValue(new Error("Cash drawer session session-1 is not open."));
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-drop-amount"), "50");
    await user.click(screen.getByTestId("cash-drawer-drop-button"));

    expect(await screen.findByText("Cash drawer session session-1 is not open.")).toBeInTheDocument();
  });

  it("shows no error when the manager cancels the login prompt", async () => {
    useStore.setState({ currentCashDrawerSession: session() });
    const user = userEvent.setup();
    render(<CashDrawerPanel />);

    await user.type(screen.getByTestId("cash-drawer-no-sale-note"), "making change");
    await user.click(screen.getByTestId("cash-drawer-no-sale-button"));
    await user.click(screen.getAllByRole("button", { name: "Cancel" })[0]);

    await waitFor(() => expect(screen.queryByLabelText("Password")).not.toBeInTheDocument());
    expect(screen.queryByText(/Cancelled/)).not.toBeInTheDocument();
    expect(api.recordCashDrawerNoSale).not.toHaveBeenCalled();
  });
});
