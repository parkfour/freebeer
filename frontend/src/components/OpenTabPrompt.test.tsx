// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OpenTabPrompt } from "./OpenTabPrompt";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Tab, VenueFeatureFlags } from "../types";

vi.mock("../lib/api", () => ({
  api: { createTab: vi.fn(), preauthTab: vi.fn(), getTab: vi.fn() },
}));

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
    id: "new-tab",
    tabName: "Bar 1",
    status: "OPEN",
    openedAt: new Date().toISOString(),
    closedAt: null,
    tableNumber: null,
    seatNumber: 1,
    cardLastFour: null,
    orderItems: [],
    paymentTransactions: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("OpenTabPrompt", () => {
  it("NAME_ONLY: opens the tab with the (editable) name, no card step shown", async () => {
    useStore.setState({ featureFlags: makeFlags({ tabOpenPolicy: "NAME_ONLY" }) });
    vi.mocked(api.createTab).mockResolvedValue(makeTab());
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<OpenTabPrompt kind="seat" number={1} defaultName="Bar 1" onDone={onDone} onCancel={vi.fn()} />);

    expect(screen.queryByTestId("open-tab-capture-card")).not.toBeInTheDocument();
    await user.clear(screen.getByTestId("open-tab-name-input"));
    await user.type(screen.getByTestId("open-tab-name-input"), "Sarah's Tab");
    await user.click(screen.getByTestId("open-tab-confirm"));

    await waitFor(() => expect(api.createTab).toHaveBeenCalledWith("Sarah's Tab", undefined, undefined, 1));
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ id: "new-tab" }));
    expect(api.preauthTab).not.toHaveBeenCalled();
  });

  it("CARD_FOR_ID: capturing a card preauths for a small nominal amount (not $0 — real processors reject a literal zero-dollar auth) and shows cardLastFour", async () => {
    useStore.setState({ featureFlags: makeFlags({ tabOpenPolicy: "CARD_FOR_ID" }) });
    vi.mocked(api.createTab).mockResolvedValue(makeTab());
    vi.mocked(api.preauthTab).mockResolvedValue({} as never);
    vi.mocked(api.getTab).mockResolvedValue(makeTab({ cardLastFour: "4242" }));
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<OpenTabPrompt kind="seat" number={1} defaultName="Bar 1" onDone={onDone} onCancel={vi.fn()} />);

    expect(screen.getByTestId("open-tab-capture-card")).toHaveTextContent("Capture Card");
    await user.click(screen.getByTestId("open-tab-capture-card"));

    await waitFor(() => expect(api.createTab).toHaveBeenCalledWith("Bar 1", undefined, undefined, 1));
    expect(api.preauthTab).toHaveBeenCalledWith("new-tab", 1, false);
    await waitFor(() => expect(screen.getByTestId("open-tab-card-captured")).toHaveTextContent("4242"));

    await user.click(screen.getByTestId("open-tab-confirm"));
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ cardLastFour: "4242" }));
    // Only one tab created across the whole flow, not a second one on confirm.
    expect(api.createTab).toHaveBeenCalledTimes(1);
  });

  it("a successful capture that returns no cardLastFour (seen live against a real Square Terminal sandbox) still advances past the capture step", async () => {
    useStore.setState({ featureFlags: makeFlags({ tabOpenPolicy: "CARD_FOR_ID" }) });
    vi.mocked(api.createTab).mockResolvedValue(makeTab());
    vi.mocked(api.preauthTab).mockResolvedValue({} as never);
    vi.mocked(api.getTab).mockResolvedValue(makeTab({ cardLastFour: null }));
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<OpenTabPrompt kind="seat" number={1} defaultName="Bar 1" onDone={onDone} onCancel={vi.fn()} />);

    await user.click(screen.getByTestId("open-tab-capture-card"));

    await waitFor(() => expect(screen.getByTestId("open-tab-card-captured-no-number")).toBeInTheDocument());
    await user.click(screen.getByTestId("open-tab-confirm"));
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ id: "new-tab" }));
  });

  it("CARD_PREAUTH: capturing a card preauths for the configured hold amount", async () => {
    useStore.setState({ featureFlags: makeFlags({ tabOpenPolicy: "CARD_PREAUTH", tabOpenPreauthAmount: "75.00" }) });
    vi.mocked(api.createTab).mockResolvedValue(makeTab());
    vi.mocked(api.preauthTab).mockResolvedValue({} as never);
    vi.mocked(api.getTab).mockResolvedValue(makeTab({ cardLastFour: "1234" }));
    const user = userEvent.setup();
    render(<OpenTabPrompt kind="seat" number={1} defaultName="Bar 1" onDone={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByTestId("open-tab-capture-card")).toHaveTextContent("Preauth $75.00");
    await user.click(screen.getByTestId("open-tab-capture-card"));

    await waitFor(() => expect(api.preauthTab).toHaveBeenCalledWith("new-tab", 75, false));
  });

  it("a declined/failed card capture is non-blocking — the tab still opens", async () => {
    useStore.setState({ featureFlags: makeFlags({ tabOpenPolicy: "CARD_PREAUTH" }) });
    vi.mocked(api.createTab).mockResolvedValue(makeTab());
    vi.mocked(api.preauthTab).mockRejectedValue(new Error("Card declined."));
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<OpenTabPrompt kind="seat" number={1} defaultName="Bar 1" onDone={onDone} onCancel={vi.fn()} />);

    await user.click(screen.getByTestId("open-tab-capture-card"));

    await waitFor(() => expect(screen.getByTestId("open-tab-card-error")).toHaveTextContent("Card declined."));
    await user.click(screen.getByTestId("open-tab-confirm"));
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ id: "new-tab" }));
  });

  it("\"Open Without Card\" skips capture entirely and still opens the tab", async () => {
    useStore.setState({ featureFlags: makeFlags({ tabOpenPolicy: "CARD_PREAUTH" }) });
    vi.mocked(api.createTab).mockResolvedValue(makeTab());
    const onDone = vi.fn();
    const user = userEvent.setup();
    render(<OpenTabPrompt kind="seat" number={1} defaultName="Bar 1" onDone={onDone} onCancel={vi.fn()} />);

    await user.click(screen.getByTestId("open-tab-skip-card"));

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ id: "new-tab" })));
    expect(api.preauthTab).not.toHaveBeenCalled();
  });

  it("cancel calls onCancel without creating a tab", async () => {
    useStore.setState({ featureFlags: makeFlags() });
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<OpenTabPrompt kind="table" number={7} defaultName="Table 7" onDone={vi.fn()} onCancel={onCancel} />);

    await user.click(screen.getByLabelText("Cancel"));
    expect(onCancel).toHaveBeenCalled();
    expect(api.createTab).not.toHaveBeenCalled();
  });
});
