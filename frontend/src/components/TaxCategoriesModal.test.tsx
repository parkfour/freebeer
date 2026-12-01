// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaxCategoriesModal } from "./TaxCategoriesModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Item, Tax, TaxCategory } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    getTaxCategories: vi.fn(),
    getTaxes: vi.fn(),
    createTax: vi.fn(),
    updateTax: vi.fn(),
    createTaxCategory: vi.fn(),
    updateTaxCategory: vi.fn(),
    deleteTaxCategory: vi.fn(),
    setItemTaxCategory: vi.fn(),
  },
}));

function makeTax(overrides: Partial<Tax> = {}): Tax {
  return { id: "tax-sales", name: "Sales tax", kind: "PERCENT", amount: "8", compound: false, sortOrder: 1, active: true, ...overrides };
}

const levy = makeTax({ id: "tax-levy", name: "Landlord levy", kind: "FLAT_PER_ITEM", amount: "0.1", sortOrder: 2 });

function makeCategory(overrides: Partial<TaxCategory> = {}): TaxCategory {
  return { id: "cat-standard", name: "Standard", isDefault: true, taxes: [makeTax()], ...overrides };
}

async function confirmStepUp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Username"), "manager1");
  await user.type(screen.getByLabelText("Password"), "hunter2");
  await user.click(screen.getByRole("button", { name: "Confirm" }));
}

const creds = { staffUsername: "manager1", staffPassword: "hunter2" };

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "item-1",
    name: "Backlot Brown",
    category: "DRAFT",
    active: true,
    taxCategoryId: "cat-standard",
    variants: [{ id: "variant-1", itemId: "item-1", name: "16oz Pint", price: "7.00", volumeOz: 16, associatedTapId: null }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ taxCategoriesOpen: true, items: [makeItem()] });
  vi.mocked(api.getTaxCategories).mockResolvedValue([makeCategory()]);
  vi.mocked(api.getTaxes).mockResolvedValue([makeTax(), levy]);
});

describe("TaxCategoriesModal", () => {
  it("does not render when closed", () => {
    useStore.setState({ taxCategoriesOpen: false });
    render(<TaxCategoriesModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lists taxes, and categories with their taxes and default badge", async () => {
    render(<TaxCategoriesModal />);
    expect(await screen.findByTestId("tax-tax-levy")).toHaveTextContent("Landlord levy $0.10/item");
    const card = await screen.findByTestId("tax-category-cat-standard");
    expect(card).toHaveTextContent("Standard");
    expect(card).toHaveTextContent("Sales tax 8%");
    expect(card).toHaveTextContent("Default");
  });

  it("creates a tax through the step-up modal", async () => {
    vi.mocked(api.createTax).mockResolvedValue(makeTax({ id: "tax-city" }));
    const user = userEvent.setup();
    render(<TaxCategoriesModal />);
    await screen.findByTestId("tax-tax-levy");

    await user.click(screen.getByTestId("tax-new"));
    await user.type(screen.getByTestId("tax-name"), "City tax");
    await user.clear(screen.getByTestId("tax-amount"));
    await user.type(screen.getByTestId("tax-amount"), "1.5");
    await user.click(screen.getByTestId("tax-compound-toggle"));
    await user.click(screen.getByTestId("tax-save"));
    await confirmStepUp(user);

    await waitFor(() =>
      expect(api.createTax).toHaveBeenCalledWith(
        { name: "City tax", kind: "PERCENT", amount: 1.5, compound: true, sortOrder: 3, active: true },
        creds
      )
    );
  });

  it("retires a tax by editing it", async () => {
    vi.mocked(api.updateTax).mockResolvedValue(levy);
    const user = userEvent.setup();
    render(<TaxCategoriesModal />);

    await user.click(await screen.findByTestId("tax-tax-levy-edit"));
    expect(screen.getByTestId("tax-kind")).toHaveValue("FLAT_PER_ITEM");
    expect(screen.getByTestId("tax-amount")).toHaveValue(0.1);
    await user.click(screen.getByTestId("tax-active-toggle"));
    await user.click(screen.getByTestId("tax-save"));
    await confirmStepUp(user);

    await waitFor(() => expect(api.updateTax).toHaveBeenCalledWith("tax-levy", expect.objectContaining({ active: false }), creds));
  });

  it("creates a category charging the chosen taxes", async () => {
    vi.mocked(api.createTaxCategory).mockResolvedValue(makeCategory({ id: "cat-food", name: "Food", isDefault: false }));
    const user = userEvent.setup();
    render(<TaxCategoriesModal />);
    await screen.findByTestId("tax-tax-levy");

    await user.click(screen.getByTestId("tax-category-new"));
    await user.type(screen.getByTestId("tax-category-name"), "Food");
    await user.click(screen.getByTestId("tax-category-tax-tax-sales"));
    await user.click(screen.getByTestId("tax-category-tax-tax-levy"));
    await user.click(screen.getByTestId("tax-category-save"));
    await confirmStepUp(user);

    await waitFor(() =>
      expect(api.createTaxCategory).toHaveBeenCalledWith(expect.objectContaining({ name: "Food", taxIds: ["tax-sales", "tax-levy"] }), creds)
    );
  });

  it("edits an existing category, pre-filling the form", async () => {
    vi.mocked(api.getTaxCategories).mockResolvedValue([makeCategory({ name: "Existing" })]);
    const user = userEvent.setup();
    render(<TaxCategoriesModal />);
    await user.click(await screen.findByTestId("tax-category-cat-standard-edit"));

    expect(screen.getByTestId("tax-category-name")).toHaveValue("Existing");
    expect(screen.getByTestId("tax-category-tax-tax-sales")).toBeChecked();
    expect(screen.getByTestId("tax-category-tax-tax-levy")).not.toBeChecked();
  });

  it("deletes a category through the step-up modal", async () => {
    vi.mocked(api.deleteTaxCategory).mockResolvedValue(undefined as any);
    const user = userEvent.setup();
    render(<TaxCategoriesModal />);

    await user.click(await screen.findByTestId("tax-category-cat-standard-delete"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.deleteTaxCategory).toHaveBeenCalledWith("cat-standard", { staffUsername: "manager1", staffPassword: "hunter2" })
    );
  });

  it("lists every item with a tax-category picker defaulted to its current assignment", async () => {
    vi.mocked(api.getTaxCategories).mockResolvedValue([makeCategory(), makeCategory({ id: "cat-food", name: "Food", isDefault: false, taxes: [] })]);
    render(<TaxCategoriesModal />);
    const select = await screen.findByTestId("item-tax-category-select-item-1");
    expect(select).toHaveValue("cat-standard");
    expect(select).toHaveTextContent("Standard (8%)");
    expect(select).toHaveTextContent("Food (no tax)");
  });

  it("reassigns an item's tax category through the step-up modal", async () => {
    vi.mocked(api.getTaxCategories).mockResolvedValue([makeCategory(), makeCategory({ id: "cat-food", name: "Food", isDefault: false, taxes: [] })]);
    vi.mocked(api.setItemTaxCategory).mockResolvedValue(makeItem({ taxCategoryId: "cat-food" }));
    const user = userEvent.setup();
    render(<TaxCategoriesModal />);

    const select = await screen.findByTestId("item-tax-category-select-item-1");
    await user.selectOptions(select, "cat-food");

    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.setItemTaxCategory).toHaveBeenCalledWith("item-1", "cat-food", { staffUsername: "manager1", staffPassword: "hunter2" })
    );
    expect(useStore.getState().items[0].taxCategoryId).toBe("cat-food");
  });
});
