// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CatalogView } from "./CatalogView";
import { useStore } from "../store/useStore";

beforeEach(() => {
  useStore.setState({ toastImportOpen: false, taxCategoriesOpen: false });
});

describe("CatalogView", () => {
  it("opens the Toast importer", async () => {
    const user = userEvent.setup();
    render(<CatalogView />);

    await user.click(screen.getByTestId("open-toast-import"));

    expect(useStore.getState().toastImportOpen).toBe(true);
  });

  it("opens the Tax Categories modal", async () => {
    const user = userEvent.setup();
    render(<CatalogView />);

    await user.click(screen.getByTestId("open-tax-categories"));

    expect(useStore.getState().taxCategoriesOpen).toBe(true);
  });
});
