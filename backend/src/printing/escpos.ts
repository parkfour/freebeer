// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

export const ESC = 0x1b;
export const GS = 0x1d;

export interface ReceiptLineItem {
  name: string;
  price: number;
}

export interface ReceiptData {
  breweryName: string;
  address: string;
  orderNumber: string;
  lineItems: ReceiptLineItem[];
  subtotal: number;
  tax: number;
  // Each tax as its own line (state, city, liquor...). When present these
  // print instead of the single Tax total; absent, the receipt prints as before.
  taxLines?: { name: string; amount: number }[];
  // Bottle/can deposit total — omitted (or 0) whenever bottle deposits
  // are disabled venue-wide or the order had no CAN_BOTTLE items, so a
  // disabled-feature receipt prints exactly as it did before this field
  // existed (see buildReceiptBuffer's "> 0" check below).
  deposit?: number;
  tip: number;
  total: number;
  cardLastFour?: string;

  // Dual-receipt (non-touch card checkout) flow only: when set, the tip
  // and total print as blank write-in lines instead of computed
  // amounts, with a suggested-amounts hint (from the venue's kiosk tip
  // tiers, reused here for consistency) above them — see
  // dual-receipt-checkout's route doc comment. copyLabel distinguishes
  // the two printed copies (merchant keeps one, customer keeps one).
  tipMode?: "blank";
  suggestedTips?: { label: string; percent: number; amount: number }[];
  copyLabel?: "MERCHANT COPY" | "CUSTOMER COPY";
}

export function initPrinter(): Buffer {
  return Buffer.from([ESC, 0x40]);
}

export function boldOn(): Buffer {
  return Buffer.from([ESC, 0x45, 0x01]);
}

export function boldOff(): Buffer {
  return Buffer.from([ESC, 0x45, 0x00]);
}

export function alignCenter(): Buffer {
  return Buffer.from([ESC, 0x61, 0x01]);
}

export function alignLeft(): Buffer {
  return Buffer.from([ESC, 0x61, 0x00]);
}

/** ASCII-encodes a line of text followed by a line feed (0x0A). */
export function textLine(text: string): Buffer {
  // eslint-disable-next-line no-control-regex
  const ascii = text.replace(/[^\x00-\x7F]/g, (ch) => (ch === "—" ? "-" : ch));
  return Buffer.concat([Buffer.from(ascii, "ascii"), Buffer.from("\n", "ascii")]);
}

function blankLine(): Buffer {
  return textLine("");
}

function moneyLine(label: string, amount: number): Buffer {
  const amountStr = `$${amount.toFixed(2)}`;
  const padding = Math.max(1, 32 - label.length - amountStr.length);
  return textLine(`${label}${" ".repeat(padding)}${amountStr}`);
}

function blankMoneyLine(label: string): Buffer {
  const blankStr = "______";
  const padding = Math.max(1, 32 - label.length - blankStr.length);
  return textLine(`${label}${" ".repeat(padding)}${blankStr}`);
}

/** The GS V paper full-cut command: 0x1D 0x56 0x42 0x00. */
export function cutPaper(): Buffer {
  return Buffer.from([GS, 0x56, 0x42, 0x00]);
}

/**
 * The standard ESC/POS cash drawer kick-out pulse: `ESC p m t1 t2`
 * (0x1B 0x70 m t1 t2). Sent to the receipt printer, not the drawer
 * directly — nearly every cash drawer is wired via RJ11/RJ12 through the
 * printer's drawer-kick port, not networked on its own, so this rides
 * the exact same LAN connection PrinterService already uses for
 * receipts.
 *
 * `pin` selects which of the printer's two drawer-kick connector pins to
 * pulse (0 or 1 — pin 2 or pin 5 on the physical connector, per the
 * printer's own numbering; most single-drawer setups use pin 0/2). `onMs`/
 * `offMs` are the pulse on/off durations; the wire format encodes them in
 * ~2ms units, each capped at 255 (~510ms) by the spec, so callers passing
 * a larger value would silently overflow a single byte — clamped here
 * instead of trusting every caller (including cash drawer model presets)
 * to respect that limit themselves.
 */
export function openDrawerPulse(pin: 0 | 1, onMs: number, offMs: number): Buffer {
  const clamp = (ms: number) => Math.min(255, Math.max(0, Math.round(ms / 2)));
  return Buffer.from([ESC, 0x70, pin, clamp(onMs), clamp(offMs)]);
}

export function buildReceiptBuffer(receipt: ReceiptData): Buffer {
  const chunks: Buffer[] = [];
  chunks.push(initPrinter());

  chunks.push(alignCenter());
  chunks.push(boldOn());
  chunks.push(textLine(receipt.breweryName));
  chunks.push(boldOff());
  chunks.push(textLine(receipt.address));
  chunks.push(blankLine());
  if (receipt.copyLabel) {
    chunks.push(boldOn());
    chunks.push(textLine(`*** ${receipt.copyLabel} ***`));
    chunks.push(boldOff());
  }
  chunks.push(textLine(`Order #${receipt.orderNumber}`));
  chunks.push(blankLine());

  chunks.push(alignLeft());
  for (const item of receipt.lineItems) {
    chunks.push(moneyLine(item.name, item.price));
  }
  chunks.push(blankLine());

  chunks.push(moneyLine("Subtotal", receipt.subtotal));
  if (receipt.taxLines && receipt.taxLines.length > 0) {
    for (const line of receipt.taxLines) chunks.push(moneyLine(line.name, line.amount));
  } else {
    chunks.push(moneyLine("Tax", receipt.tax));
  }
  if (receipt.deposit && receipt.deposit > 0) {
    chunks.push(moneyLine("Bottle/Can Deposit", receipt.deposit));
  }
  if (receipt.tipMode === "blank") {
    if (receipt.suggestedTips?.length) {
      chunks.push(textLine("Suggested tip:"));
      for (const { label, percent, amount } of receipt.suggestedTips) {
        chunks.push(textLine(`  ${label} ${percent}%: $${amount.toFixed(2)}`));
      }
    }
    chunks.push(blankMoneyLine("Tip"));
    chunks.push(boldOn());
    chunks.push(blankMoneyLine("Total"));
    chunks.push(boldOff());
  } else {
    chunks.push(moneyLine("Tip", receipt.tip));
    chunks.push(boldOn());
    chunks.push(moneyLine("Total", receipt.total));
    chunks.push(boldOff());
  }

  if (receipt.cardLastFour) {
    chunks.push(blankLine());
    chunks.push(textLine(`CARD ****${receipt.cardLastFour}`));
    chunks.push(blankLine());
    chunks.push(textLine("X_________________________"));
    chunks.push(textLine("SIGNATURE"));
  }

  chunks.push(blankLine());
  chunks.push(blankLine());
  chunks.push(cutPaper());

  return Buffer.concat(chunks);
}
