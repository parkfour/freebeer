// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PricingRulesModal } from "./PricingRulesModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { PricingRule } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    getPricingRules: vi.fn(),
    createPricingRule: vi.fn(),
    updatePricingRule: vi.fn(),
    deletePricingRule: vi.fn(),
    activatePricingRule: vi.fn(),
    deactivatePricingRule: vi.fn(),
  },
}));

function makeRule(overrides: Partial<PricingRule> = {}): PricingRule {
  return {
    id: "rule-1",
    name: "Happy Hour",
    active: true,
    scopeType: "CATEGORY",
    categoryScope: "DRAFT",
    tapId: null,
    itemId: null,
    variantId: null,
    scheduleType: "RECURRING",
    recurringDaysOfWeek: [1, 2, 3, 4, 5],
    recurringStartTime: "16:00",
    recurringEndTime: "18:00",
    rangeStart: null,
    rangeEnd: null,
    manualActivatedAt: null,
    manualExpiresAt: null,
    discountType: "PERCENT_OFF",
    discountValue: "20",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    pricingRulesOpen: true,
    taps: [{ id: "tap-1", tapNumber: 1, beerName: "Foggy Ridge Haze", style: "IPA", abv: 6.5, kegCapacityOz: 1984, remainingOz: 1984, active: true }],
    items: [
      {
        id: "item-1",
        name: "Backlot Brown",
        category: "DRAFT", taxCategoryId: "00000000-0000-0000-0000-000000000001",
        active: true,
        variants: [{ id: "variant-1", itemId: "item-1", name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: "tap-1" }],
      },
    ],
  });
  vi.mocked(api.getPricingRules).mockResolvedValue([]);
});

describe("PricingRulesModal", () => {
  it("does not render when closed", () => {
    useStore.setState({ pricingRulesOpen: false });
    render(<PricingRulesModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lists existing rules with scope/schedule/discount summaries", async () => {
    vi.mocked(api.getPricingRules).mockResolvedValue([makeRule()]);
    render(<PricingRulesModal />);
    const card = await screen.findByTestId("pricing-rule-rule-1");
    expect(card).toHaveTextContent("Happy Hour");
    expect(card).toHaveTextContent("DRAFT");
    expect(card).toHaveTextContent("20% off");
    expect(card).toHaveTextContent("Active");
  });

  it("shows an Activate/Deactivate button only for MANUAL-schedule rules", async () => {
    vi.mocked(api.getPricingRules).mockResolvedValue([
      makeRule({ id: "recurring-rule" }),
      makeRule({ id: "manual-rule", scheduleType: "MANUAL", recurringDaysOfWeek: [] }),
    ]);
    render(<PricingRulesModal />);
    await screen.findByTestId("pricing-rule-recurring-rule");
    expect(screen.queryByTestId("pricing-rule-recurring-rule-toggle")).not.toBeInTheDocument();
    expect(screen.getByTestId("pricing-rule-manual-rule-toggle")).toBeInTheDocument();
  });

  it("creates a CATEGORY-scoped RECURRING rule through the step-up modal", async () => {
    vi.mocked(api.createPricingRule).mockResolvedValue(makeRule());
    const user = userEvent.setup();
    render(<PricingRulesModal />);
    await waitFor(() => expect(api.getPricingRules).toHaveBeenCalled());

    await user.click(screen.getByTestId("pricing-rule-new"));
    await user.type(screen.getByTestId("pricing-rule-name"), "Happy Hour");
    // Defaults already: CATEGORY/DRAFT, RECURRING Mon-Fri 16:00-18:00, PERCENT_OFF
    await user.clear(screen.getByTestId("pricing-rule-discount-value"));
    await user.type(screen.getByTestId("pricing-rule-discount-value"), "25");
    await user.click(screen.getByTestId("pricing-rule-save"));

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.createPricingRule).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Happy Hour",
          scopeType: "CATEGORY",
          categoryScope: "DRAFT",
          scheduleType: "RECURRING",
          discountType: "PERCENT_OFF",
          discountValue: 25,
        }),
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
  });

  it("switching scope to TAP shows a tap picker, and to VARIANT shows a variant picker", async () => {
    const user = userEvent.setup();
    render(<PricingRulesModal />);
    await user.click(screen.getByTestId("pricing-rule-new"));

    await user.click(screen.getByTestId("pricing-rule-scope-TAP"));
    expect(screen.getByTestId("pricing-rule-tap-select")).toHaveTextContent("Foggy Ridge Haze");

    await user.click(screen.getByTestId("pricing-rule-scope-VARIANT"));
    expect(screen.getByTestId("pricing-rule-variant-select")).toHaveTextContent("Backlot Brown — 16oz Pint");
  });

  it("switching schedule to MANUAL hides the recurring/date fields and shows a hint instead", async () => {
    const user = userEvent.setup();
    render(<PricingRulesModal />);
    await user.click(screen.getByTestId("pricing-rule-new"));

    expect(screen.getByTestId("pricing-rule-start-time")).toBeInTheDocument();
    await user.click(screen.getByTestId("pricing-rule-schedule-MANUAL"));
    expect(screen.queryByTestId("pricing-rule-start-time")).not.toBeInTheDocument();
    expect(screen.getByText(/Activate\/Deactivate button/)).toBeInTheDocument();
  });

  it("edits an existing rule, pre-filling the form", async () => {
    vi.mocked(api.getPricingRules).mockResolvedValue([makeRule({ name: "Existing Rule", discountValue: "15" })]);
    const user = userEvent.setup();
    render(<PricingRulesModal />);
    await user.click(await screen.findByTestId("pricing-rule-rule-1-edit"));

    expect(screen.getByTestId("pricing-rule-name")).toHaveValue("Existing Rule");
    expect(screen.getByTestId("pricing-rule-discount-value")).toHaveValue(15);
  });

  it("deletes a rule through the step-up modal", async () => {
    vi.mocked(api.getPricingRules).mockResolvedValue([makeRule()]);
    vi.mocked(api.deletePricingRule).mockResolvedValue(undefined as any);
    const user = userEvent.setup();
    render(<PricingRulesModal />);

    await user.click(await screen.findByTestId("pricing-rule-rule-1-delete"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.deletePricingRule).toHaveBeenCalledWith("rule-1", { staffUsername: "manager1", staffPassword: "hunter2" })
    );
  });

  it("activates a MANUAL rule ('kick the keg') through the step-up modal", async () => {
    vi.mocked(api.getPricingRules).mockResolvedValue([makeRule({ scheduleType: "MANUAL", recurringDaysOfWeek: [] })]);
    vi.mocked(api.activatePricingRule).mockResolvedValue(makeRule({ scheduleType: "MANUAL", manualActivatedAt: new Date().toISOString() }));
    const user = userEvent.setup();
    render(<PricingRulesModal />);

    await user.click(await screen.findByTestId("pricing-rule-rule-1-toggle"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(api.activatePricingRule).toHaveBeenCalledWith("rule-1", { staffUsername: "manager1", staffPassword: "hunter2" }));
  });
});
