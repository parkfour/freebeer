// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastImporterModal } from "./ToastImporterModal";
import { useStore } from "../store/useStore";
import { api } from "../lib/api";
import type { ToastImportPreview, ToastParsedItem } from "../types";

vi.mock("../lib/api", () => ({
  api: {
    previewToastMenuImport: vi.fn(),
    commitToastMenuImport: vi.fn(),
    getItems: vi.fn().mockResolvedValue([]),
  },
}));

function makePreview(): ToastImportPreview {
  return {
    dryRun: true,
    warnings: [],
    items: [
      {
        name: "House IPA",
        category: "DRAFT",
        rawCategory: "Draft Beer",
        requiresTapAssignment: true,
        variants: [
          { name: "16oz Pint", price: 7, volumeOz: 16, sku: "IPA-16", rowNumber: 1 },
          { name: "32oz Crowler", price: 13, volumeOz: 32, sku: "IPA-32", rowNumber: 2 },
        ],
      },
      {
        name: "Seasonal Sour",
        category: "MERCH",
        rawCategory: "Seasonal Specials",
        requiresTapAssignment: false,
        variants: [{ name: "16oz Pint", price: 8, volumeOz: 16, sku: null, rowNumber: 3 }],
      },
    ],
  };
}

function makeCsvFile(): File {
  return new File(["Menu Item,Sales Category,Price\nHouse IPA,Draft Beer,7.00\n"], "menu.csv", { type: "text/csv" });
}

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({ toastImportOpen: true, items: [] });
});

describe("ToastImporterModal", () => {
  it("does not render when closed", () => {
    useStore.setState({ toastImportOpen: false });
    render(<ToastImporterModal />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the drag-and-drop upload zone first", () => {
    render(<ToastImporterModal />);
    expect(screen.getByTestId("toast-import-dropzone")).toBeInTheDocument();
    expect(screen.queryByTestId("toast-import-preview-table")).not.toBeInTheDocument();
  });

  it("parses a selected file and shows the preview table with parsed items", async () => {
    vi.mocked(api.previewToastMenuImport).mockResolvedValue(makePreview());
    const user = userEvent.setup();
    render(<ToastImporterModal />);

    const input = screen.getByTestId("toast-import-file-input");
    await user.upload(input, makeCsvFile());

    await waitFor(() => expect(screen.getByTestId("toast-import-preview-table")).toBeInTheDocument());
    expect(screen.getByTestId("toast-import-row-0")).toHaveTextContent("House IPA");
    expect(screen.getByTestId("toast-import-row-0")).toHaveTextContent("16oz Pint — $7.00");
    expect(screen.getByTestId("toast-import-row-0")).toHaveTextContent("needs tap");
    expect(screen.getByTestId("toast-import-row-1")).toHaveTextContent("Seasonal Sour");
    expect(screen.getByTestId("toast-import-row-1")).not.toHaveTextContent("needs tap");
  });

  it("shows parser warnings when present", async () => {
    const preview = makePreview();
    preview.warnings = [{ rowNumber: 5, message: 'Row 5: unrecognized category "Seasonal Specials" — defaulted to MERCH.' }];
    vi.mocked(api.previewToastMenuImport).mockResolvedValue(preview);
    const user = userEvent.setup();
    render(<ToastImporterModal />);

    await user.upload(screen.getByTestId("toast-import-file-input"), makeCsvFile());

    await waitFor(() => expect(screen.getByTestId("toast-import-warnings")).toBeInTheDocument());
    expect(screen.getByTestId("toast-import-warnings")).toHaveTextContent("unrecognized category");
  });

  it("shows a parse error and stays on the upload step when preview fails", async () => {
    vi.mocked(api.previewToastMenuImport).mockRejectedValue(new Error('This CSV has no "Menu Item" column.'));
    const user = userEvent.setup();
    render(<ToastImporterModal />);

    await user.upload(screen.getByTestId("toast-import-file-input"), makeCsvFile());

    await waitFor(() => expect(screen.getByTestId("toast-import-error")).toHaveTextContent(/Menu Item/));
    expect(screen.getByTestId("toast-import-dropzone")).toBeInTheDocument();
  });

  it("lets a manager override a miscategorized item's category before importing, and sends the override on commit", async () => {
    vi.mocked(api.previewToastMenuImport).mockResolvedValue(makePreview());
    vi.mocked(api.commitToastMenuImport).mockResolvedValue({ dryRun: false, itemCount: 2, variantCount: 3, items: [] });
    const user = userEvent.setup();
    render(<ToastImporterModal />);

    await user.upload(screen.getByTestId("toast-import-file-input"), makeCsvFile());
    await waitFor(() => expect(screen.getByTestId("toast-import-preview-table")).toBeInTheDocument());

    // "Seasonal Sour" was defaulted to MERCH but is actually a draft pour — override it to DRAFT.
    await user.selectOptions(screen.getByTestId("toast-import-category-1"), "DRAFT");

    await user.click(screen.getByTestId("toast-import-confirm"));

    // Commit is MANAGE_MENU_IMPORT-privileged server-side — same step-up
    // modal every other privileged write in this app uses.
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(api.commitToastMenuImport).toHaveBeenCalled());
    const [committed, creds] = vi.mocked(api.commitToastMenuImport).mock.calls[0];
    expect((committed as ToastParsedItem[])[1].name).toBe("Seasonal Sour");
    expect((committed as ToastParsedItem[])[1].category).toBe("DRAFT");
    expect((committed as ToastParsedItem[])[1].requiresTapAssignment).toBe(true);
    expect(creds).toEqual({ staffUsername: "manager1", staffPassword: "hunter2" });
  });

  it("shows the completion summary and refreshes the item list after a successful import", async () => {
    vi.mocked(api.previewToastMenuImport).mockResolvedValue(makePreview());
    vi.mocked(api.commitToastMenuImport).mockResolvedValue({ dryRun: false, itemCount: 2, variantCount: 3, items: [] });
    const user = userEvent.setup();
    render(<ToastImporterModal />);

    await user.upload(screen.getByTestId("toast-import-file-input"), makeCsvFile());
    await waitFor(() => expect(screen.getByTestId("toast-import-preview-table")).toBeInTheDocument());
    await user.click(screen.getByTestId("toast-import-confirm"));
    await user.type(screen.getByLabelText("Username"), "manager1");
    await user.type(screen.getByLabelText("Password"), "hunter2");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByTestId("toast-import-done")).toBeInTheDocument());
    expect(screen.getByTestId("toast-import-done")).toHaveTextContent("2 items");
    expect(screen.getByTestId("toast-import-done")).toHaveTextContent("3 variants");
    expect(screen.getByTestId("toast-import-done")).toHaveTextContent("1 item still needs a tap assigned");
    expect(api.getItems).toHaveBeenCalled();
  });

  it('lets the manager go back and pick a different file via "Choose a different file"', async () => {
    vi.mocked(api.previewToastMenuImport).mockResolvedValue(makePreview());
    const user = userEvent.setup();
    render(<ToastImporterModal />);

    await user.upload(screen.getByTestId("toast-import-file-input"), makeCsvFile());
    await waitFor(() => expect(screen.getByTestId("toast-import-preview-table")).toBeInTheDocument());

    await user.click(screen.getByText("Choose a different file"));
    expect(screen.getByTestId("toast-import-dropzone")).toBeInTheDocument();
  });
});
