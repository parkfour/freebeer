// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { sendBufferToPrinter, type MinimalWritableSocket, type PrinterSocketConnector } from "../../src/printing/PrinterSocketClient.js";

function makeSuccessSocket(onWrite: (buf: Buffer) => void): { socket: MinimalWritableSocket; emitter: EventEmitter } {
  const emitter = new EventEmitter();
  const socket: MinimalWritableSocket = {
    write: (data: any, cb?: any) => {
      onWrite(Buffer.isBuffer(data) ? data : Buffer.from(data));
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
  return { socket, emitter };
}

function makeErroringSocket(message: string): MinimalWritableSocket {
  const emitter = new EventEmitter();
  const socket: MinimalWritableSocket = {
    write: () => true,
    once: (event: string, cb: (...a: any[]) => void) => {
      emitter.once(event, cb);
      return socket as any;
    },
    end: () => socket as any,
    destroy: () => socket as any,
  };
  queueMicrotask(() => emitter.emit("error", new Error(message)));
  return socket;
}

function makeHangingSocket(): MinimalWritableSocket {
  const emitter = new EventEmitter();
  const socket: MinimalWritableSocket = {
    write: () => true,
    once: (event: string, cb: (...a: any[]) => void) => {
      emitter.once(event, cb);
      return socket as any;
    },
    end: () => socket as any,
    destroy: () => socket as any,
  };
  return socket; // never emits connect or error
}

describe("sendBufferToPrinter", () => {
  it("connects, writes the exact byte buffer, and resolves once flushed", async () => {
    let written: Buffer | null = null;
    const { socket, emitter } = makeSuccessSocket((buf) => (written = buf));
    const connect: PrinterSocketConnector = () => socket;

    const payload = Buffer.from([0x1b, 0x40, 0x41, 0x42]);
    const promise = sendBufferToPrinter("192.168.1.90", payload, { connect });
    emitter.emit("connect");

    await promise;
    expect(written).toEqual(payload);
  });

  it("rejects when the printer connection errors out (e.g. offline/refused)", async () => {
    const connect: PrinterSocketConnector = () => makeErroringSocket("connect ECONNREFUSED 192.168.1.90:9100");

    await expect(sendBufferToPrinter("192.168.1.90", Buffer.from([0x00]), { connect })).rejects.toThrow(
      /ECONNREFUSED/
    );
  });

  it("rejects with a timeout error when the printer never responds", async () => {
    const connect: PrinterSocketConnector = () => makeHangingSocket();

    await expect(
      sendBufferToPrinter("192.168.1.91", Buffer.from([0x00]), { connect, timeoutMs: 20 })
    ).rejects.toThrow(/Timed out/);
  });
});
