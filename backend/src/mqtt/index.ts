// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { startEmbeddedBroker, type EmbeddedBroker } from "./broker.js";
import { startScaleTelemetryListener, type ScaleTelemetryListener } from "./scaleListener.js";

export interface MqttSubsystem {
  broker: EmbeddedBroker | null;
  listener: ScaleTelemetryListener;
  stop(): Promise<void>;
}

/**
 * Boots the scale telemetry subsystem. By default it starts its own
 * embedded Aedes broker on MQTT_BROKER_PORT (1883) — no external/internet
 * broker required, keeping scale telemetry entirely on the taproom LAN. If
 * MQTT_BROKER_URL is set instead, it connects the listener to that broker
 * (e.g. a real one running on dedicated LAN hardware) rather than starting
 * an embedded one. Set MQTT_ENABLED=false to disable telemetry entirely.
 */
export async function startMqttSubsystem(): Promise<MqttSubsystem | null> {
  if (process.env.MQTT_ENABLED === "false") return null;

  const externalUrl = process.env.MQTT_BROKER_URL;
  let broker: EmbeddedBroker | null = null;
  let brokerUrl = externalUrl;

  if (!brokerUrl) {
    const port = Number(process.env.MQTT_BROKER_PORT ?? 1883);
    broker = await startEmbeddedBroker(port);
    brokerUrl = `mqtt://localhost:${broker.port}`;
    console.log(`[mqtt] Embedded broker listening on port ${broker.port}`);
  }

  const listener = await startScaleTelemetryListener(brokerUrl);
  console.log(`[mqtt] Scale telemetry listener subscribed to ${brokerUrl}`);

  return {
    broker,
    listener,
    stop: async () => {
      await listener.stop();
      if (broker) await broker.stop();
    },
  };
}
