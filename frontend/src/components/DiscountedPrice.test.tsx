// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DiscountedPrice } from "./DiscountedPrice";

describe("DiscountedPrice", () => {
  it("shows just the price when there is no discount", () => {
    render(<DiscountedPrice price="7.00" />);
    expect(screen.getByText("$7.00")).toBeInTheDocument();
  });

  it("shows the original price struck through, the discounted price, and the rule name", () => {
    render(<DiscountedPrice price={4} originalPrice={7} ruleName="Kick the Keg" />);
    expect(screen.getByText("$7.00")).toHaveClass("line-through");
    expect(screen.getByText("$4.00")).toBeInTheDocument();
    expect(screen.getByText("Kick the Keg")).toBeInTheDocument();
  });

  it("omits the rule-name line when ruleName is absent", () => {
    render(<DiscountedPrice price={4} originalPrice={7} />);
    expect(screen.getByText("$4.00")).toBeInTheDocument();
    expect(screen.queryByText("Kick the Keg")).not.toBeInTheDocument();
  });
});
