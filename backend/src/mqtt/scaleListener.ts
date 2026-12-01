// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

import mqtt, { type MqttClient } from "mqtt";
import { parseScalePayload, InvalidScalePayloadError, type ScalePayload } from "./scaleTelemetry.js";
import {
  processScaleReading,
  UnknownTapError,
  UncalibratedTapError,
  type ScaleReadingResult,
} from "../services/scaleTelemetryService.js";

export const SCALE_TOPIC_PATTERN = "taproom/scales/tap/+/weight";

let activeMqttClient: MqttClient | null = null;

export function getMqttClient(): MqttClient | null {
  return activeMqttClient;
}

export function publishMqtt(topic: string, message: string | Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!activeMqttClient) {
      // MQTT disabled or not yet connected
      resolve();
      return;
    }
    activeMqttClient.publish(topic, message, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

export interface ScaleTelemetryListener {
  client: MqttClient;
  stop(): Promise<void>;
}

export interface ScaleListenerOptions {
  /** Test hook: fires after every message is processed, success or failure. */
  onProcessed?: (result: ScaleReadingResult | null, error: Error | null, raw: ScalePayload | null) => void;
}

/**
 * Connects to the local MQTT broker and subscribes to
 * taproom/scales/tap/+/weight. A malformed payload, an unknown tap number,
 * or an uncalibrated tap (no tare weight on file) is logged and skipped —
 * one bad/late reading from a single scale never crashes the listener or
 * blocks readings from other taps.
 */
export function startScaleTelemetryListener(
  brokerUrl: string,
  options: ScaleListenerOptions = {}
): Promise<ScaleTelemetryListener> {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(brokerUrl);

    const onConnect = () => {
      activeMqttClient = client;
      client.subscribe(SCALE_TOPIC_PATTERN, (err) => {
        if (err) {
          if (activeMqttClient === client) activeMqttClient = null;
          client.end(true);
          reject(err);
          return;
        }
        cleanup();
        resolve({
          client,
          stop: () =>
            new Promise<void>((res) => {
              if (activeMqttClient === client) activeMqttClient = null;
              client.end(true, {}, () => res());
            }),
        });
      });
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      client.removeListener("connect", onConnect);
      client.removeListener("error", onError);
    };

    client.on("connect", onConnect);
    client.on("error", onError);

    client.on("message", async (_topic, message) => {
      let payload: ScalePayload | null = null;
      try {
        payload = parseScalePayload(message);
        const result = await processScaleReading(payload);
        if (result.flagged) {
          console.warn(
            `[scaleListener] Tap ${result.tapNumber} variance ${result.varianceOz.toFixed(1)}oz exceeds threshold — flagged for line flush/spillage check.`
          );
        }
        options.onProcessed?.(result, null, payload);
      } catch (err) {
        const error = err as Error;
        if (error instanceof InvalidScalePayloadError) {
          console.warn(`[scaleListener] Dropping message on ${_topic}: ${error.message}`);
        } else if (error instanceof UnknownTapError || error instanceof UncalibratedTapError) {
          console.warn(`[scaleListener] ${error.message}`);
        } else {
          console.error("[scaleListener] Unexpected error processing scale reading:", error);
        }
        options.onProcessed?.(null, error, payload);
      }
    });
  });
}
