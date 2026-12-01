// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { computeSubtotal, computeTaxBreakdown, computeDeposit } from "./billing";
import type { OrderItem } from "../types";
import type { TipSelection } from "./guestApi";

export function computeGuestTipAmount(subtotal: number, tip: TipSelection): number {
  if (tip.type === "percent") {
    return Math.round(subtotal * (tip.percent / 100) * 100) / 100;
  }
  return Math.round(Math.max(0, tip.amount) * 100) / 100;
}

export function computeGuestTotal(orderItems: OrderItem[], tip: TipSelection, depositAmount = 0) {
  const subtotal = computeSubtotal(orderItems);
  const { lines: taxLines, total: tax } = computeTaxBreakdown(orderItems);
  const deposit = computeDeposit(orderItems, depositAmount);
  const tipAmount = computeGuestTipAmount(subtotal, tip);
  return { subtotal, tax, taxLines, deposit, tip: tipAmount, total: subtotal + tax + deposit + tipAmount };
}
