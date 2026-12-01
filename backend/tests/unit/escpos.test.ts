// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import {
  ESC,
  GS,
  initPrinter,
  boldOn,
  boldOff,
  alignCenter,
  alignLeft,
  textLine,
  cutPaper,
  openDrawerPulse,
  buildReceiptBuffer,
} from "../../src/printing/escpos.js";
import type { ReceiptData } from "../../src/printing/escpos.js";

describe("ESC/POS command builders", () => {
  it("produces the ESC @ initialize command", () => {
    expect(initPrinter()).toEqual(Buffer.from([0x1b, 0x40]));
  });

  it("produces bold on/off commands", () => {
    expect(boldOn()).toEqual(Buffer.from([ESC, 0x45, 0x01]));
    expect(boldOff()).toEqual(Buffer.from([ESC, 0x45, 0x00]));
  });

  it("produces center/left alignment commands", () => {
    expect(alignCenter()).toEqual(Buffer.from([ESC, 0x61, 0x01]));
    expect(alignLeft()).toEqual(Buffer.from([ESC, 0x61, 0x00]));
  });

  it("encodes a text line as ASCII bytes followed by a newline", () => {
    const buf = textLine("Freebeer Taproom");
    expect(buf.toString("ascii")).toBe("Freebeer Taproom\n");
  });

  it("produces the exact GS V paper cut command 0x1D 0x56 0x42 0x00", () => {
    expect(cutPaper()).toEqual(Buffer.from([GS, 0x56, 0x42, 0x00]));
    expect(cutPaper()).toEqual(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
  });

  it("produces the ESC p m t1 t2 drawer kick pulse, encoding ms as ~2ms units", () => {
    expect(openDrawerPulse(0, 60, 120)).toEqual(Buffer.from([ESC, 0x70, 0, 30, 60]));
    expect(openDrawerPulse(1, 100, 100)).toEqual(Buffer.from([ESC, 0x70, 1, 50, 50]));
  });

  it("clamps drawer pulse durations to a single byte (0-255 units, ~510ms)", () => {
    expect(openDrawerPulse(0, 10_000, 10_000)).toEqual(Buffer.from([ESC, 0x70, 0, 255, 255]));
    expect(openDrawerPulse(0, -50, 0)).toEqual(Buffer.from([ESC, 0x70, 0, 0, 0]));
  });
});

describe("buildReceiptBuffer", () => {
  const receipt: ReceiptData = {
    breweryName: "Freebeer Taproom",
    address: "123 Mash Ave, Beertown",
    orderNumber: "A-1042",
    lineItems: [
      { name: "Foggy Ridge Haze — 16oz Pint", price: 7.75 },
      { name: "Depot Street Porter — 32oz Crowler", price: 14.2 },
    ],
    subtotal: 21.95,
    tax: 1.76,
    tip: 4.0,
    total: 27.71,
  };

  it("prints each tax on its own line when given a breakdown, instead of one Tax total", () => {
    const text = buildReceiptBuffer({ ...receipt, taxLines: [{ name: "State tax", amount: 1.37 }, { name: "City tax", amount: 0.39 }] }).toString("ascii");
    expect(text).toContain("State tax");
    expect(text).toContain("1.37");
    expect(text).toContain("City tax");
    expect(text).toContain("0.39");
    expect(text).not.toMatch(/\bTax\b\s+\$?1\.76/);
  });

  it("prints the single Tax total when there's no breakdown, as before", () => {
    expect(buildReceiptBuffer(receipt).toString("ascii")).toMatch(/Tax.*1\.76/);
  });

  it("starts with the initialize command and ends with the paper cut command", () => {
    const buf = buildReceiptBuffer(receipt);
    expect(buf.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
    expect(buf.subarray(buf.length - 4)).toEqual(Buffer.from([0x1d, 0x56, 0x42, 0x00]));
  });

  it("includes the brewery header, order number, and every line item", () => {
    const text = buildReceiptBuffer(receipt).toString("ascii");
    expect(text).toContain("Freebeer Taproom");
    expect(text).toContain("123 Mash Ave, Beertown");
    expect(text).toContain("A-1042");
    expect(text).toContain("Foggy Ridge Haze — 16oz Pint".replace("—", "-"));
    expect(text).toContain("7.75");
    expect(text).toContain("Depot Street Porter — 32oz Crowler".replace("—", "-"));
    expect(text).toContain("14.20");
  });

  it("includes subtotal, tax, tip, and total lines with correct values", () => {
    const text = buildReceiptBuffer(receipt).toString("ascii");
    expect(text).toMatch(/Subtotal.*21\.95/);
    expect(text).toMatch(/Tax.*1\.76/);
    expect(text).toMatch(/Tip.*4\.00/);
    expect(text).toMatch(/Total.*27\.71/);
  });

  it("includes a card signature block when the receipt is a card payment", () => {
    const text = buildReceiptBuffer({ ...receipt, cardLastFour: "4242" }).toString("ascii");
    expect(text).toContain("4242");
    expect(text).toMatch(/SIGNATURE/i);
  });

  it("omits the signature block for cash/no-card receipts", () => {
    const text = buildReceiptBuffer(receipt).toString("ascii");
    expect(text).not.toMatch(/SIGNATURE/i);
  });

  it("contains exactly one paper cut command, at the very end", () => {
    const buf = buildReceiptBuffer(receipt);
    const cutSeq = Buffer.from([0x1d, 0x56, 0x42, 0x00]);
    let count = 0;
    for (let i = 0; i <= buf.length - cutSeq.length; i++) {
      if (buf.subarray(i, i + cutSeq.length).equals(cutSeq)) count++;
    }
    expect(count).toBe(1);
    expect(buf.subarray(buf.length - cutSeq.length).equals(cutSeq)).toBe(true);
  });
});

describe("buildReceiptBuffer dual-receipt (blank tip) mode", () => {
  const receipt: ReceiptData = {
    breweryName: "Freebeer Taproom",
    address: "123 Mash Ave, Beertown",
    orderNumber: "A-1042",
    lineItems: [{ name: "Foggy Ridge Haze — 16oz Pint", price: 7.75 }],
    subtotal: 7.75,
    tax: 0.62,
    tip: 0,
    total: 8.37,
    cardLastFour: "4242",
    tipMode: "blank",
    suggestedTips: [
      { label: "Low", percent: 18, amount: 1.51 },
      { label: "Medium", percent: 20, amount: 1.68 },
      { label: "High", percent: 25, amount: 2.1 },
    ],
    copyLabel: "MERCHANT COPY",
  };

  it("prints blank write-in lines for tip and total instead of computed amounts", () => {
    const text = buildReceiptBuffer(receipt).toString("ascii");
    expect(text).toMatch(/Tip.*_{4,}/);
    expect(text).toMatch(/Total.*_{4,}/);
    expect(text).not.toMatch(/Tip.*0\.00/);
    expect(text).not.toMatch(/Total.*8\.37/);
  });

  it("prints the suggested tip amounts, with the percentage, as a hint", () => {
    const text = buildReceiptBuffer(receipt).toString("ascii");
    expect(text).toContain("Suggested tip");
    expect(text).toContain("Low 18%: $1.51");
    expect(text).toContain("Medium 20%: $1.68");
    expect(text).toContain("High 25%: $2.10");
  });

  it("still prints the signature block for a card blank-tip receipt", () => {
    const text = buildReceiptBuffer(receipt).toString("ascii");
    expect(text).toContain("4242");
    expect(text).toMatch(/SIGNATURE/i);
  });

  it("prints the copy label distinguishing merchant vs customer copies", () => {
    const merchantText = buildReceiptBuffer(receipt).toString("ascii");
    expect(merchantText).toContain("MERCHANT COPY");

    const customerText = buildReceiptBuffer({ ...receipt, copyLabel: "CUSTOMER COPY" }).toString("ascii");
    expect(customerText).toContain("CUSTOMER COPY");
  });

  it("omits the copy label when not set (normal single-receipt checkouts)", () => {
    const text = buildReceiptBuffer({ ...receipt, copyLabel: undefined }).toString("ascii");
    expect(text).not.toContain("COPY");
  });
});
