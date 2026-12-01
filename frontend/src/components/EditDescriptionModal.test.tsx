// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditDescriptionModal } from "./EditDescriptionModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { Item, Tap } from "../types";

vi.mock("../lib/api", () => ({
  api: { updateTap: vi.fn(), updateItem: vi.fn() },
}));

const tap: Tap = {
  id: "tap-1",
  tapNumber: 1,
  beerName: "Foggy Ridge Haze",
  style: "New England IPA",
  abv: 6.8,
  kegCapacityOz: 1984,
  remainingOz: 1500,
  active: true,
  description: null,
  internalNotes: null,
};

const item: Item = {
  id: "item-1",
  name: "Taproom Sticker",
  category: "MERCH", taxCategoryId: "00000000-0000-0000-0000-000000000001",
  active: true,
  description: null,
  internalNotes: null,
  variants: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ taps: [tap], items: [item], editTapId: null, editItemId: null });
});

describe("EditDescriptionModal", () => {
  it("renders nothing when neither editTapId nor editItemId is set", () => {
    render(<EditDescriptionModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("saves a tap's description and internal notes, then closes", async () => {
    useStore.setState({ editTapId: "tap-1" });
    vi.mocked(api.updateTap).mockResolvedValue({ ...tap, description: "Bright and citrusy.", internalNotes: "Pours foamy." });
    const user = userEvent.setup();
    render(<EditDescriptionModal />);

    await user.type(screen.getByTestId("edit-description-input"), "Bright and citrusy.");
    await user.type(screen.getByTestId("edit-internal-notes-input"), "Pours foamy.");
    await user.click(screen.getByTestId("edit-description-save"));

    // PATCH /api/taps/:id is privileged (routes/taps.ts) — saving a tap's
    // description now goes through the same step-up modal every other
    // privileged action uses.
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(api.updateTap).toHaveBeenCalledWith(
        "tap-1",
        { description: "Bright and citrusy.", internalNotes: "Pours foamy." },
        { staffUsername: "manager1", staffPassword: "hunter2" }
      )
    );
    expect(useStore.getState().taps[0].description).toBe("Bright and citrusy.");
    expect(useStore.getState().editTapId).toBeNull();
  });

  it("saves an item's description via api.updateItem when editing an item", async () => {
    useStore.setState({ editItemId: "item-1" });
    vi.mocked(api.updateItem).mockResolvedValue({ ...item, description: "Soft and cozy." });
    const user = userEvent.setup();
    render(<EditDescriptionModal />);

    await user.type(screen.getByTestId("edit-description-input"), "Soft and cozy.");
    await user.click(screen.getByTestId("edit-description-save"));

    expect(api.updateItem).toHaveBeenCalledWith("item-1", { description: "Soft and cozy.", internalNotes: "" });
    expect(useStore.getState().items[0].description).toBe("Soft and cozy.");
    expect(useStore.getState().editItemId).toBeNull();
  });

  it("closes without saving on Cancel", async () => {
    useStore.setState({ editTapId: "tap-1" });
    const user = userEvent.setup();
    render(<EditDescriptionModal />);

    await user.type(screen.getByTestId("edit-description-input"), "Should not save.");
    await user.click(screen.getByText("Cancel"));

    expect(api.updateTap).not.toHaveBeenCalled();
    expect(useStore.getState().editTapId).toBeNull();
  });
});
