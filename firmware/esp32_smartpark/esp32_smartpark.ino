/*
 * SmartPark Chennai — ESP32 Parking Slot Sensor Firmware
 * ------------------------------------------------------
 * Hardware:
 *   - ESP32 DevKit v1 (Wi-Fi)
 *   - HC-SR04 Ultrasonic Distance Sensor (or IR obstacle sensor)
 *     - TRIG -> GPIO 5
 *     - ECHO -> GPIO 18
 *     - VCC  -> 5V (VIN), GND -> GND
 *   - Status LED: Built-in GPIO 2 (ON = vehicle occupied, BLINK = Wi-Fi connecting)
 *
 * Telemetry:
 *   - Sends HTTP POST JSON to /api/v1/iot/sensor-data
 *   - Pushes immediately when occupancy state changes
 *   - Sends periodic heartbeat every 10 seconds (within 15s backend online window)
 */

#include <WiFi.h>
#include <HTTPClient.h>

// ===================== USER CONFIGURATION =====================
const char* WIFI_SSID     = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

// Replace with your FastAPI backend URL (no trailing slash)
// Example local: "http://192.168.1.100:8000/api/v1/iot/sensor-data"
// Example cloud: "https://your-app.onrender.com/api/v1/iot/sensor-data"
const char* SERVER_URL    = "http://192.168.1.100:8000/api/v1/iot/sensor-data";

const char* DEVICE_ID     = "PARK-ESP32-001";
const char* SLOT_NUMBER   = "A1";
const char* IOT_API_KEY   = "smartpark-esp32-secret-2026";
// ==============================================================

// Pin Definitions
const int TRIG_PIN = 5;
const int ECHO_PIN = 18;
const int LED_PIN  = 2;

// Detection & Timing Constants
const float OCCUPIED_THRESHOLD_CM = 50.0;   // Vehicle detected if distance < 50 cm
const unsigned long HEARTBEAT_INTERVAL_MS = 10000; // 10s heartbeat (< 15s backend timeout)
const unsigned long SAMPLE_INTERVAL_MS    = 500;   // Poll sensor every 500ms

bool lastOccupiedState = false;
bool hasInitialReading = false;
unsigned long lastHeartbeatMs = 0;
unsigned long lastSampleMs    = 0;
unsigned long packetCounter   = 0;

float readDistanceCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  long duration = pulseIn(ECHO_PIN, HIGH, 30000); // 30ms timeout (~5m max)
  if (duration == 0) {
    return 999.0; // No echo / open bay
  }
  return (duration * 0.0343f) / 2.0f;
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  Serial.print("[WiFi] Connecting to ");
  Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 30) {
    digitalWrite(LED_PIN, !digitalRead(LED_PIN));
    delay(500);
    Serial.print(".");
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] Connected! IP: " + WiFi.localIP().toString());
  } else {
    Serial.println("\n[WiFi] Connection failed, will retry...");
  }
}

void sendTelemetry(bool isOccupied, float distanceCm, bool isHeartbeat) {
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
    if (WiFi.status() != WL_CONNECTED) return;
  }

  HTTPClient http;
  http.begin(SERVER_URL);
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-IoT-API-Key", IOT_API_KEY);

  packetCounter++;
  long rssi = WiFi.RSSI();
  unsigned long uptimeMs = millis();

  char payload[384];
  snprintf(
    payload,
    sizeof(payload),
    "{\"device_id\":\"%s\",\"slot_number\":\"%s\",\"is_occupied\":%s,\"status\":\"%s\",\"distance_cm\":%.2f,\"rssi\":%ld,\"packet_count\":%lu,\"heartbeat\":%s,\"timestamp_ms\":%lu,\"api_key\":\"%s\"}",
    DEVICE_ID,
    SLOT_NUMBER,
    isOccupied ? "true" : "false",
    isOccupied ? "OCCUPIED" : "EMPTY",
    distanceCm,
    rssi,
    packetCounter,
    isHeartbeat ? "true" : "false",
    uptimeMs,
    IOT_API_KEY
  );

  int httpCode = http.POST((uint8_t*)payload, strlen(payload));
  if (httpCode > 0) {
    String response = http.getString();
    Serial.printf("[HTTP %d] %s -> %s\n", httpCode, isHeartbeat ? "Heartbeat" : "StateChange", response.c_str());
  } else {
    Serial.printf("[HTTP Error] %s\n", http.errorToString(httpCode).c_str());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);

  Serial.println("\n=== SmartPark Chennai ESP32 Sensor Node ===");
  connectWiFi();
}

void loop() {
  unsigned long now = millis();
  if (now - lastSampleMs < SAMPLE_INTERVAL_MS) {
    return;
  }
  lastSampleMs = now;

  float distanceCm = readDistanceCm();
  bool isOccupied = (distanceCm > 0.5 && distanceCm < OCCUPIED_THRESHOLD_CM);
  digitalWrite(LED_PIN, isOccupied ? HIGH : LOW);

  bool stateChanged = (!hasInitialReading) || (isOccupied != lastOccupiedState);
  bool heartbeatDue = (now - lastHeartbeatMs >= HEARTBEAT_INTERVAL_MS);

  if (stateChanged || heartbeatDue) {
    bool isHeartbeat = !stateChanged && heartbeatDue;
    sendTelemetry(isOccupied, distanceCm, isHeartbeat);
    lastOccupiedState = isOccupied;
    hasInitialReading = true;
    lastHeartbeatMs = now;
  }
}
