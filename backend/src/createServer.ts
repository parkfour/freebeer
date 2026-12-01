// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createServer } from "node:http";
import { Server as IOServer } from "socket.io";
import { createApp } from "./app.js";
import { setIO, attachConnectionHandlers } from "./sockets/io.js";
import { isSameOrigin } from "./lib/sameOrigin.js";

export function buildServer() {
  const app = createApp();
  const httpServer = createServer(app);
  // WebSockets bypass CORS entirely, so the handshake's Origin is checked
  // directly: a foreign page on a staff tablet must not be able to join
  // the staff room on that tablet's network trust.
  const io = new IOServer(httpServer, {
    allowRequest: (req, callback) => callback(null, isSameOrigin(req.headers.origin, req.headers.host)),
  });
  setIO(io);
  attachConnectionHandlers(io);
  return { app, httpServer, io };
}
