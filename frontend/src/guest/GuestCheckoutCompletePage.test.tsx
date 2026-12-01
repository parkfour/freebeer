// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import GuestCheckoutCompletePage from "./GuestCheckoutCompletePage";
import { guestApi } from "../lib/guestApi";

vi.mock("../lib/guestApi", () => ({ guestApi: { finalizeCheckout: vi.fn() } }));

// Where a guest lands after a redirect-based card check (e.g. 3D Secure).
function renderAt(query: string) {
  return render(
    <MemoryRouter initialEntries={[`/table/qr-1/checkout-complete${query}`]}>
      <Routes>
        <Route path="/table/:qrToken/checkout-complete" element={<GuestCheckoutCompletePage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GuestCheckoutCompletePage", () => {
  it("finalizes the payment named in the return URL and confirms success", async () => {
    vi.mocked(guestApi.finalizeCheckout).mockResolvedValue({ stillProcessing: false } as never);
    renderAt("?tabId=tab-1&transactionId=txn-1");

    expect(screen.getByText(/Confirming your payment/)).toBeInTheDocument();
    expect(await screen.findByText("You're all set!")).toBeInTheDocument();
    expect(guestApi.finalizeCheckout).toHaveBeenCalledWith("tab-1", "txn-1");
  });

  it("refuses to guess when the return URL is missing its checkout details", async () => {
    renderAt("?tabId=tab-1");
    expect(await screen.findByText("Missing checkout details.")).toBeInTheDocument();
    expect(guestApi.finalizeCheckout).not.toHaveBeenCalled();
  });

  it("shows the server's error with a way back to the table", async () => {
    vi.mocked(guestApi.finalizeCheckout).mockRejectedValue(new Error("Your card was declined."));
    renderAt("?tabId=tab-1&transactionId=txn-1");

    expect(await screen.findByText("Your card was declined.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to your table" })).toHaveAttribute("href", "/table/qr-1");
  });

  it("polls while the payment is processing, then asks the guest to check back", async () => {
    vi.mocked(guestApi.finalizeCheckout).mockResolvedValue({ stillProcessing: true } as never);
    renderAt("?tabId=tab-1&transactionId=txn-1");

    expect(await screen.findByText(/still processing/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(guestApi.finalizeCheckout).toHaveBeenCalledTimes(4);
  }, 12000);
});
