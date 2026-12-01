// SPDX-FileCopyrightText: 2026 ParkFour, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * Freebeer Taproom — ESP32 Keg Scale Smart Firmware
 * ------------------------------------------------------------------
 * Reads a load cell via an HX711 amplifier and publishes the keg's gross
 * weight to the taproom's local MQTT broker (Aedes/Mosquitto), matching
 * backend/src/mqtt/scaleTelemetry.ts.
 *
 * Features:
 *   - Zero-Config Web Serial provisioning via the Owner Portal (no manual sketch edits)
 *   - Non-Volatile Storage (NVS) via Preferences.h for Wi-Fi, tap assignment & calibration
 *   - Automatic Boot & Periodic Heartbeat Announcement via HTTP POST to /api/scales/announce
 *   - Over-The-Air (OTA) firmware updates via HTTPUpdate triggered over MQTT
 *
 * Hardware:
 *   - ESP32-WROOM / ESP32-DevKit board
 *   - HX711 load cell amplifier breakout
 *   - 150–250 lb load cell / platform scale
 *
 * Wiring (default pins, adjust if needed):
 *   HX711 DT  -> ESP32 GPIO 16
 *   HX711 SCK -> ESP32 GPIO 4
 *   HX711 VCC -> 3V3 (or 5V, check breakout)
 *   HX711 GND -> GND
 *
 * Zero and calibration (Arduino IDE Serial Monitor at 115200, "Newline"):
 *   - The first boot zeroes the scale, so first power it with the platform
 *     EMPTY. The zero point is saved and reused on every later boot: a
 *     power cut with a full keg on the platform must not re-zero it, or
 *     the keg would read as empty. Re-zero any time with nothing on it:
 *       CMD:TARE
 *   - Then put something of known weight on it (e.g. a 20 lb plate) and
 *     send its weight in pounds; the factor is computed and saved:
 *       CMD:CAL 20
 *   - Each tap's EMPTY KEG weight is not set here: it's entered once in
 *     Manager Settings -> Keg Scales, and applied on the server.
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <HTTPUpdate.h>
#include <PubSubClient.h>
#include <Preferences.h>
#include <esp_system.h>
#include <esp_chip_info.h>
#include "HX711.h"

// Firmware version string — reported in boot announce & OTA verification
const char* FIRMWARE_VERSION = "1.0.0";

// NVS storage keys
Preferences prefs;
const char* NVS_NAMESPACE = "freebeer";

// Configuration (loaded from NVS, falls back to defaults)
String wifiSsid        = "TaproomStaffWiFi";
String wifiPassword    = "change-me";
String serverHost      = "taproom.local";
uint16_t serverPort    = 80;
uint16_t mqttPort      = 1883;
int tapNumber          = 1;
float calibrationFactor = 2280.0;
long zeroOffset        = 0;     // HX711 raw reading with the platform empty
bool hasZeroOffset     = false;

// Load cell pins
const int HX711_DT_PIN  = 16;
const int HX711_SCK_PIN = 4;

const unsigned long PUBLISH_INTERVAL_MS = 5000;    // Telemetry publish interval
const unsigned long HEARTBEAT_INTERVAL_MS = 300000; // 5 min announce heartbeat

HX711 scale;
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

unsigned long lastPublish = 0;
unsigned long lastHeartbeat = 0;
bool initialAnnounceDone = false;

String getMacAddress() {
  String mac = WiFi.macAddress();
  mac.toUpperCase();
  return mac;
}

String getChipModel() {
  esp_chip_info_t chip_info;
  esp_chip_info(&chip_info);
  String model = "ESP32";
  if (chip_info.model == CHIP_ESP32) model = "ESP32-WROOM";
  return model + " (Rev " + String(chip_info.revision) + ", " + String(chip_info.cores) + " core)";
}

String getBootReason() {
  esp_reset_reason_t reason = esp_reset_reason();
  switch (reason) {
    case ESP_RST_POWERON:   return "POWERON_RESET";
    case ESP_RST_SW:        return "SW_CPU_RESET";
    case ESP_RST_PANIC:     return "CRASH_RESET";
    case ESP_RST_INT_WDT:   return "WDT_RESET";
    case ESP_RST_BROWNOUT:  return "BROWNOUT_RESET";
    default:                return "RESET_CODE_" + String(reason);
  }
}

void loadSettings() {
  prefs.begin(NVS_NAMESPACE, false);
  wifiSsid        = prefs.getString("ssid", wifiSsid);
  wifiPassword    = prefs.getString("pass", wifiPassword);
  serverHost      = prefs.getString("host", serverHost);
  tapNumber       = prefs.getInt("tap", tapNumber);
  calibrationFactor = prefs.getFloat("cal", calibrationFactor);
  hasZeroOffset   = prefs.isKey("zero");
  zeroOffset      = prefs.getLong("zero", 0);
  prefs.end();
}

void saveSettings() {
  prefs.begin(NVS_NAMESPACE, false);
  prefs.putString("ssid", wifiSsid);
  prefs.putString("pass", wifiPassword);
  prefs.putString("host", serverHost);
  prefs.putInt("tap", tapNumber);
  prefs.putFloat("cal", calibrationFactor);
  if (hasZeroOffset) prefs.putLong("zero", zeroOffset);
  prefs.end();
}

// Zeroes at whatever is on the platform now and saves it (see the header).
void zeroAndSave() {
  scale.tare(20);
  zeroOffset = scale.get_offset();
  hasZeroOffset = true;
  saveSettings();
}

void sendDeviceInfoSerial() {
  String json = "FREEBEER_SCALE:{\"mac\":\"" + getMacAddress() +
                "\",\"chip\":\"" + getChipModel() +
                "\",\"flashMb\":" + String(ESP.getFlashChipSize() / (1024 * 1024)) +
                ",\"version\":\"" + String(FIRMWARE_VERSION) +
                "\",\"tap\":" + String(tapNumber) +
                ",\"ssid\":\"" + wifiSsid + "\"}";
  Serial.println(json);
}

void handleSerialCommands() {
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();

  if (line == "CMD:INFO") {
    sendDeviceInfoSerial();
    return;
  }

  if (line == "CMD:TARE") {
    zeroAndSave();
    Serial.println("OK:TARED");
    return;
  }

  if (line.startsWith("CMD:CAL ")) {
    float knownLbs = line.substring(8).toFloat();
    if (knownLbs <= 0) {
      Serial.println("ERR:CAL needs the weight in pounds, e.g. CMD:CAL 20");
      return;
    }
    calibrationFactor = (scale.read_average(20) - scale.get_offset()) / knownLbs;
    scale.set_scale(calibrationFactor);
    saveSettings();
    Serial.println("OK:CAL " + String(calibrationFactor, 2));
    return;
  }

  if (line.startsWith("CMD:CONFIG ")) {
    String payload = line.substring(11);
    // Simple parser for key fields from JSON string
    int ssidIdx = payload.indexOf("\"ssid\":\"");
    if (ssidIdx != -1) {
      int end = payload.indexOf("\"", ssidIdx + 8);
      if (end != -1) wifiSsid = payload.substring(ssidIdx + 8, end);
    }
    int passIdx = payload.indexOf("\"pass\":\"");
    if (passIdx != -1) {
      int end = payload.indexOf("\"", passIdx + 8);
      if (end != -1) wifiPassword = payload.substring(passIdx + 8, end);
    }
    int hostIdx = payload.indexOf("\"host\":\"");
    if (hostIdx != -1) {
      int end = payload.indexOf("\"", hostIdx + 8);
      if (end != -1) serverHost = payload.substring(hostIdx + 8, end);
    }
    int tapIdx = payload.indexOf("\"tap\":");
    if (tapIdx != -1) {
      int end = payload.indexOf(",", tapIdx + 6);
      if (end == -1) end = payload.indexOf("}", tapIdx + 6);
      if (end != -1) tapNumber = payload.substring(tapIdx + 6, end).toInt();
    }

    saveSettings();
    Serial.println("OK:CONFIG_SAVED");
    delay(500);
    ESP.restart();
  }
}

void sendAnnouncePayload() {
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  String url = "http://" + serverHost + ":" + String(serverPort) + "/api/scales/announce";
  http.begin(url);
  http.addHeader("Content-Type", "application/json");

  String json = "{\"mac\":\"" + getMacAddress() +
                "\",\"ip\":\"" + WiFi.localIP().toString() +
                "\",\"chip\":\"" + getChipModel() +
                "\",\"flashMb\":" + String(ESP.getFlashChipSize() / (1024 * 1024)) +
                ",\"firmwareVersion\":\"" + String(FIRMWARE_VERSION) +
                "\",\"tapNumber\":" + String(tapNumber) +
                ",\"bootReason\":\"" + getBootReason() +
                "\",\"rssi\":" + String(WiFi.RSSI()) +
                ",\"calibrationFactor\":" + String(calibrationFactor) + "}";

  int code = http.POST(json);
  if (code > 0) {
    Serial.println("[announce] Delivered payload to server (HTTP " + String(code) + ")");
    initialAnnounceDone = true;
  } else {
    Serial.println("[announce] Delivery failed: " + http.errorToString(code));
  }
  http.end();
}

void performOtaUpdate(String url) {
  // The server sends a path; fetch it from the server this board already uses.
  if (url.startsWith("/")) url = "http://" + serverHost + ":" + String(serverPort) + url;
  Serial.println("[ota] Starting OTA firmware update from: " + url);
  WiFiClient otaClient;
  t_httpUpdate_return ret = httpUpdate.update(otaClient, url);

  switch (ret) {
    case HTTP_UPDATE_FAILED:
      Serial.printf("[ota] Update failed. Error (%d): %s\n", httpUpdate.getLastError(), httpUpdate.getLastErrorString().c_str());
      break;
    case HTTP_UPDATE_NO_UPDATES:
      Serial.println("[ota] No updates needed.");
      break;
    case HTTP_UPDATE_OK:
      Serial.println("[ota] Update successfully flashed! Rebooting...");
      break;
  }
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  String message;
  for (unsigned int i = 0; i < length; i++) message += (char)payload[i];
  Serial.println("[mqtt] Received on " + String(topic) + ": " + message);

  // Check if OTA command
  if (String(topic).endsWith("/ota")) {
    int urlIdx = message.indexOf("\"url\":\"");
    if (urlIdx != -1) {
      int end = message.indexOf("\"", urlIdx + 7);
      if (end != -1) {
        String otaUrl = message.substring(urlIdx + 7, end);
        performOtaUpdate(otaUrl);
      }
    }
  }
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.print("Connecting to Wi-Fi: " + wifiSsid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPassword.c_str());

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(500);
    Serial.print(".");
    handleSerialCommands();
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\nWi-Fi connected! IP: " + WiFi.localIP().toString());
    sendAnnouncePayload();
  } else {
    Serial.println("\nWi-Fi connection timed out. Awaiting serial configuration...");
  }
}

void connectMQTT() {
  if (WiFi.status() != WL_CONNECTED) return;
  mqtt.setServer(serverHost.c_str(), mqttPort);
  mqtt.setCallback(onMqttMessage);

  if (!mqtt.connected()) {
    Serial.print("Connecting to MQTT broker...");
    String clientId = "scale-" + getMacAddress();

    // Setup LWT (Last Will and Testament) so the broker knows when scale drops
    String willTopic = "taproom/scales/tap/" + String(tapNumber) + "/status";
    if (mqtt.connect(clientId.c_str(), willTopic.c_str(), 1, true, "{\"status\":\"offline\"}")) {
      Serial.println(" connected.");
      mqtt.publish(willTopic.c_str(), "{\"status\":\"online\"}", true);

      // Subscribe to OTA topics
      mqtt.subscribe(("taproom/scales/tap/" + String(tapNumber) + "/ota").c_str());
      mqtt.subscribe(("taproom/scales/" + getMacAddress() + "/ota").c_str());
      mqtt.subscribe("taproom/scales/all/ota");
    } else {
      Serial.println(" failed, rc=" + String(mqtt.state()));
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(100);

  loadSettings();
  sendDeviceInfoSerial();

  scale.begin(HX711_DT_PIN, HX711_SCK_PIN);
  scale.set_scale(calibrationFactor);
  if (hasZeroOffset) {
    scale.set_offset(zeroOffset);
  } else {
    zeroAndSave(); // first boot only: the platform must be empty (see the header)
  }

  connectWiFi();
  connectMQTT();
}

void loop() {
  handleSerialCommands();

  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long lastWifiRetry = 0;
    if (millis() - lastWifiRetry > 10000) {
      lastWifiRetry = millis();
      connectWiFi();
    }
  } else {
    if (!mqtt.connected()) {
      static unsigned long lastMqttRetry = 0;
      if (millis() - lastMqttRetry > 5000) {
        lastMqttRetry = millis();
        connectMQTT();
      }
    } else {
      mqtt.loop();
    }

    // Periodic heartbeat / announce check
    unsigned long now = millis();
    if (now - lastHeartbeat >= HEARTBEAT_INTERVAL_MS) {
      lastHeartbeat = now;
      sendAnnouncePayload();
    }

    // Telemetry publish
    if (now - lastPublish >= PUBLISH_INTERVAL_MS) {
      lastPublish = now;

      float grossWeightLbs = scale.get_units(10);
      if (grossWeightLbs < 0) grossWeightLbs = 0;

      char topic[64];
      snprintf(topic, sizeof(topic), "taproom/scales/tap/%d/weight", tapNumber);

      char payload[160];
      snprintf(
        payload, sizeof(payload),
        "{\"tap_id\":%d,\"gross_weight_lbs\":%.2f,\"timestamp\":%lu,\"mac\":\"%s\",\"v\":\"%s\"}",
        tapNumber, grossWeightLbs, (unsigned long)(millis() / 1000),
        getMacAddress().c_str(), FIRMWARE_VERSION
      );

      mqtt.publish(topic, payload);
    }
  }

  delay(20);
}
