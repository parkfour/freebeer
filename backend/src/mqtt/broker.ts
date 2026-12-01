// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createServer, type Server as NetServer } from "node:net";
import { Aedes } from "aedes";

export interface EmbeddedBroker {
  aedes: Aedes;
  server: NetServer;
  port: number;
  stop(): Promise<void>;
}

/**
 * Starts a local, in-process MQTT broker (Aedes) so the taproom's scales
 * (and this listener) can talk MQTT entirely over the LAN, with no
 * external internet-hosted broker involved — consistent with the
 * local-first design of the rest of this system. Pass port 0 for an
 * ephemeral port (used by tests).
 */
export async function startEmbeddedBroker(port = 1883): Promise<EmbeddedBroker> {
  const aedes = await Aedes.createBroker();
  const server = createServer(aedes.handle);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, resolve);
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;

  return {
    aedes,
    server,
    port: actualPort,
    stop: () =>
      new Promise<void>((res) => {
        server.close(() => aedes.close(() => res()));
      }),
  };
}
