// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { HeaderBar } from "./HeaderBar";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { PaymentTransaction, Tab } from "../types";

vi.mock("../lib/api", () => ({
  api: { getVersion: vi.fn(), createTab: vi.fn() },
}));

function renderHeaderBar() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<HeaderBar />} />
        <Route path="/settings" element={<div data-testid="settings-page-stub">Settings page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

function awaitingTipTab(createdAt: string, overrides: Partial<Tab> = {}): Tab {
  const txn: PaymentTransaction = {
    id: "txn-1",
    tabId: "tab-1",
    providerId: "MOCK",
    state: "AUTHORIZED",
    amount: "10.00",
    tipAmount: "0",
    providerTransactionId: "mock_pi_1",
    createdAt,
  };
  return {
    id: "tab-1",
    tabName: "Table 5",
    status: "AWAITING_TIP",
    openedAt: createdAt,
    closedAt: null,
    orderItems: [],
    paymentTransactions: [txn],
    ...overrides,
  };
}

describe("HeaderBar build info", () => {
  it("shows the version and commit once fetched", async () => {
    vi.mocked(api.getVersion).mockResolvedValue({ version: "v0.3.0", commit: "a1b2c3d" });
    useStore.setState({ tabs: [] });

    renderHeaderBar();

    await waitFor(() => expect(screen.getByTestId("build-info")).toHaveTextContent("v0.3.0 · a1b2c3d"));
  });

  it("doesn't render build info at all if the version fetch fails", async () => {
    vi.mocked(api.getVersion).mockRejectedValue(new Error("not found"));
    useStore.setState({ tabs: [] });

    renderHeaderBar();

    await waitFor(() => expect(api.getVersion).toHaveBeenCalled());
    expect(screen.queryByTestId("build-info")).not.toBeInTheDocument();
  });
});

describe("HeaderBar cash drawer / reports buttons", () => {
  it("opens the cash drawer panel and owner reports modal via the store", async () => {
    vi.mocked(api.getVersion).mockResolvedValue({ version: "v0.3.0", commit: "a1b2c3d" });
    useStore.setState({ tabs: [], cashDrawerPanelOpen: false, ownerReportsOpen: false, currentCashDrawerSession: null });
    const user = userEvent.setup();
    renderHeaderBar();

    await user.click(screen.getByTestId("open-cash-drawer-panel"));
    expect(useStore.getState().cashDrawerPanelOpen).toBe(true);

    await user.click(screen.getByTestId("open-owner-reports"));
    expect(useStore.getState().ownerReportsOpen).toBe(true);
  });

  it("opens the settle-card-tips worklist via the store — a separate action from the cash drawer panel", async () => {
    vi.mocked(api.getVersion).mockResolvedValue({ version: "v0.3.0", commit: "a1b2c3d" });
    useStore.setState({ tabs: [], settleCardTipsOpen: false });
    const user = userEvent.setup();
    renderHeaderBar();

    await user.click(screen.getByTestId("open-settle-card-tips"));
    expect(useStore.getState().settleCardTipsOpen).toBe(true);
  });

  it("navigates to the /settings page — Manager Settings is a routed page, not a modal", async () => {
    vi.mocked(api.getVersion).mockResolvedValue({ version: "v0.3.0", commit: "a1b2c3d" });
    useStore.setState({ tabs: [] });
    const user = userEvent.setup();
    renderHeaderBar();

    await user.click(screen.getByTestId("open-manager-settings"));
    expect(screen.getByTestId("settings-page-stub")).toBeInTheDocument();
  });
});

describe("HeaderBar settle-card-tips badge", () => {
  it("shows no badge when nothing is AWAITING_TIP", () => {
    useStore.setState({ tabs: [] });
    renderHeaderBar();
    expect(screen.queryByTestId("settle-card-tips-badge")).not.toBeInTheDocument();
  });

  it("shows a count badge (amber) for a recent AWAITING_TIP tab", () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1h ago
    useStore.setState({ tabs: [awaitingTipTab(recent)] });
    renderHeaderBar();
    const badge = screen.getByTestId("settle-card-tips-badge");
    expect(badge).toHaveTextContent("1");
    expect(badge.className).toContain("bg-amber-400");
  });

  it("turns the badge red once any pending tab is stale (>= 24h)", () => {
    const stale = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(); // 25h ago
    useStore.setState({ tabs: [awaitingTipTab(stale)] });
    renderHeaderBar();
    const badge = screen.getByTestId("settle-card-tips-badge");
    expect(badge.className).toContain("bg-red-500");
  });

  it("counts multiple pending tabs", () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    useStore.setState({
      tabs: [awaitingTipTab(recent, { id: "tab-1" }), awaitingTipTab(recent, { id: "tab-2", tabName: "Table 6" })],
    });
    renderHeaderBar();
    expect(screen.getByTestId("settle-card-tips-badge")).toHaveTextContent("2");
  });
});

describe("HeaderBar in just-tabs mode", () => {
  it("opens a walk-up tab from New Tab and selects it, with no seat or table", async () => {
    vi.mocked(api.getVersion).mockResolvedValue({ version: "v0.6.0", commit: "abc1234" });
    const created: Tab = {
      id: "tab-new",
      tabName: "Sarah",
      status: "OPEN",
      openedAt: new Date().toISOString(),
      closedAt: null,
      orderItems: [],
      paymentTransactions: [],
    };
    vi.mocked(api.createTab).mockResolvedValue(created);
    useStore.setState({
      tabs: [],
      selectedTabId: null,
      featureFlags: { floorPlanEnabled: false, tabOpenPolicy: "NAME_ONLY" } as never,
    });
    const user = userEvent.setup();
    renderHeaderBar();

    expect(screen.getByTestId("open-floor-map")).toHaveAttribute("aria-label", "Open Tabs");
    await user.click(screen.getByTestId("new-tab"));
    expect(screen.getByTestId("open-tab-confirm")).toBeDisabled(); // a name is required
    await user.type(screen.getByTestId("open-tab-name-input"), "Sarah");
    await user.click(screen.getByTestId("open-tab-confirm"));

    await waitFor(() => expect(api.createTab).toHaveBeenCalledWith("Sarah"));
    expect(useStore.getState().selectedTabId).toBe("tab-new");
    expect(useStore.getState().tabs).toContainEqual(created);
  });

  it("has no New Tab button when tabs open from the floor map", () => {
    vi.mocked(api.getVersion).mockResolvedValue({ version: "v0.6.0", commit: "abc1234" });
    useStore.setState({ tabs: [], featureFlags: { floorPlanEnabled: true } as never });
    renderHeaderBar();
    expect(screen.queryByTestId("new-tab")).not.toBeInTheDocument();
    expect(screen.getByTestId("open-floor-map")).toHaveAttribute("aria-label", "Floor Map");
  });
});
