// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { buildKitchenTicketBuffer, printKitchenTicket } from "../../src/printing/kitchenTicket.js";
import type { PrinterSocketConnector } from "../../src/printing/PrinterSocketClient.js";

function successConnector(onWrite?: (buf: Buffer) => void): PrinterSocketConnector {
  return () => {
    const emitter = new EventEmitter();
    const socket = {
      write: (data: any, cb?: any) => {
        onWrite?.(Buffer.isBuffer(data) ? data : Buffer.from(data));
        queueMicrotask(() => cb?.());
        return true;
      },
      once: (event: string, cb: (...a: any[]) => void) => {
        emitter.once(event, cb);
        return socket as any;
      },
      end: () => socket as any,
      destroy: () => socket as any,
    };
    queueMicrotask(() => emitter.emit("connect"));
    return socket;
  };
}

function offlineConnector(): PrinterSocketConnector {
  return () => {
    const emitter = new EventEmitter();
    const socket = {
      write: () => true,
      once: (event: string, cb: (...a: any[]) => void) => {
        emitter.once(event, cb);
        return socket as any;
      },
      end: () => socket as any,
      destroy: () => socket as any,
    };
    queueMicrotask(() => emitter.emit("error", new Error("connect ECONNREFUSED")));
    return socket;
  };
}

const ticket = { itemName: "Nachos", variantName: "Regular", tableLabel: "Table 5", createdAt: new Date("2026-09-02T12:00:00Z") };

describe("buildKitchenTicketBuffer", () => {
  it("starts with the ESC @ init command and never includes a price", () => {
    const buffer = buildKitchenTicketBuffer(ticket);
    expect(buffer.subarray(0, 2)).toEqual(Buffer.from([0x1b, 0x40]));
    expect(buffer.toString("ascii")).toContain("Table 5");
    expect(buffer.toString("ascii")).toContain("Nachos - Regular");
    expect(buffer.toString("ascii")).not.toMatch(/\$/);
  });
});

describe("printKitchenTicket", () => {
  it("sends the ticket buffer and reports success", async () => {
    let sentBytes: Buffer | null = null;
    const result = await printKitchenTicket("192.168.1.95", ticket, { connect: successConnector((b) => (sentBytes = b)) });
    expect(result.printed).toBe(true);
    expect(result.error).toBeUndefined();
    expect(sentBytes).not.toBeNull();
  });

  it("returns a failure result (never throws) when the printer is offline", async () => {
    const result = await printKitchenTicket("192.168.1.99", ticket, { connect: offlineConnector() });
    expect(result.printed).toBe(false);
    expect(result.error).toMatch(/ECONNREFUSED/);
  });
});
