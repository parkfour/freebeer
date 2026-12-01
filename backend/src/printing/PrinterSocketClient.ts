// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import net from "node:net";

export type MinimalWritableSocket = Pick<net.Socket, "write" | "once" | "end" | "destroy">;

export type PrinterSocketConnector = (ip: string, port: number) => MinimalWritableSocket;

export const DEFAULT_PRINTER_PORT = 9100;
const DEFAULT_SEND_TIMEOUT_MS = 3000;

export function defaultPrinterConnector(ip: string, port: number): MinimalWritableSocket {
  return net.connect({ host: ip, port });
}

/**
 * Opens a raw TCP connection to a thermal printer on the taproom LAN and
 * writes the given ESC/POS byte buffer directly to port 9100 (or the
 * configured port). Resolves once the bytes are flushed and the socket
 * closes cleanly; rejects on connection failure, socket error, or timeout
 * so the caller (PrinterService) can fall back to the DB print queue.
 */
export function sendBufferToPrinter(
  ip: string,
  buffer: Buffer,
  options: { port?: number; timeoutMs?: number; connect?: PrinterSocketConnector } = {}
): Promise<void> {
  const port = options.port ?? DEFAULT_PRINTER_PORT;
  const timeoutMs = options.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;
  const connect = options.connect ?? defaultPrinterConnector;

  return new Promise((resolve, reject) => {
    let settled = false;
    const socket = connect(ip, port);

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error(`Timed out sending to printer at ${ip}:${port}`));
    }, timeoutMs);

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    socket.once("error", fail);
    socket.once("connect", () => {
      socket.write(buffer, (err?: Error | null) => {
        if (err) return fail(err);
        socket.end();
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      });
    });
  });
}
