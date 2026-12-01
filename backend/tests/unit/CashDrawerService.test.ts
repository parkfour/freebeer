// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { kickDrawer } from "../../src/printing/CashDrawerService.js";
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

const config = { printerIp: "192.168.1.90", pulsePin: 0, pulseOnMs: 60, pulseOffMs: 120 };

describe("CashDrawerService.kickDrawer", () => {
  it("sends the ESC p drawer pulse to the configured printer and reports success", async () => {
    let sentBytes: Buffer | null = null;
    const result = await kickDrawer(config, { connect: successConnector((b) => (sentBytes = b)) });

    expect(result.kicked).toBe(true);
    expect(result.error).toBeUndefined();
    expect(sentBytes).toEqual(Buffer.from([0x1b, 0x70, 0, 30, 60]));
  });

  it("returns a failure result (never throws) when the printer is offline", async () => {
    const result = await kickDrawer(config, { connect: offlineConnector() });

    expect(result.kicked).toBe(false);
    expect(result.error).toMatch(/ECONNREFUSED/);
  });
});
