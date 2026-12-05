/*
 * SmartPark Chennai — ESP32 LoRa Receiver & Web Serial Bridge (Module 2)
 * ----------------------------------------------------------------------
 * Hardware:
 *   - LoRa Ra-02 433MHz (SS = GPIO 5, RST = GPIO 14, DIO0 = GPIO 26)
 *   - nRF24L01 Relay (CE = GPIO 4, CSN = GPIO 15)
 *   - Onboard Blue LED = GPIO 2
 *
 * Output:
 *   - Sends LoRa ACK:<slotId> back to Module 1-1 / Module 1-2
 *   - Forwards raw packet over nRF24L01 ("PARK1")
 *   - Emits normalized JSON lines over USB Serial (115200 baud) for
 *     frontend/src/services/hardwareBridge.js (Web Serial API)
 */

#include <SPI.h>
#include <LoRa.h>
#include <nRF24L01.h>
#include <RF24.h>

// Onboard Blue LED on ESP32 NodeMCU
#define BLUE_LED  2

// LoRa Ra-02 Pins
#define LORA_SS   5
#define LORA_RST  14
#define LORA_DIO0 26

// nRF24L01 Pins
#define NRF_CE    4
#define NRF_CSN   15

RF24 radio(NRF_CE, NRF_CSN);
const byte nrfAddress[6] = "PARK1";

// Connection tracking timestamps for Node 1 and Node 2
unsigned long lastSeenNode1 = 0;
unsigned long lastSeenNode2 = 0;
bool node1EverConnected = false;
bool node2EverConnected = false;
String node1Status = "FREE";
String node2Status = "FREE";
unsigned long packetCounter = 0;

// If a node doesn't send data for 10 seconds, consider it disconnected
const unsigned long CONNECTION_TIMEOUT = 10000;

void setup() {
  Serial.begin(115200);
  while (!Serial);

  // Setup onboard Blue LED (starts OFF)
  pinMode(BLUE_LED, OUTPUT);
  digitalWrite(BLUE_LED, LOW);

  // Deselect both SPI radios before initialization
  pinMode(LORA_SS, OUTPUT);
  pinMode(NRF_CSN, OUTPUT);
  digitalWrite(LORA_SS, HIGH);
  digitalWrite(NRF_CSN, HIGH);

  // 1. Initialize LoRa Ra-02
  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(433E6)) {
    Serial.println("LoRa init failed! Check wiring and antenna.");
    while (1);
  }
  LoRa.setSyncWord(0xF3);
  Serial.println("Module 2 LoRa Receiver Ready!");

  // 2. Initialize nRF24L01
  if (!radio.begin()) {
    Serial.println("nRF24L01 not responding! Check 3.3V & capacitor.");
    while (1);
  }
  radio.openWritingPipe(nrfAddress);
  radio.setPALevel(RF24_PA_LOW);
  radio.stopListening();
  Serial.println("Module 2 nRF24L01 Relay Ready!");
}

long parseDiffValue(const String& msg) {
  int idx = msg.indexOf("DIFF:");
  if (idx < 0) return -1;
  return msg.substring(idx + 5).toInt();
}

String parseStatusValue(const String& msg) {
  if (msg.indexOf("OCCUPIED") >= 0) return "OCCUPIED";
  return "FREE";
}

void loop() {
  unsigned long now = millis();
  bool node1Online = node1EverConnected && (now - lastSeenNode1 < CONNECTION_TIMEOUT);
  bool node2Online = node2EverConnected && (now - lastSeenNode2 < CONNECTION_TIMEOUT);

  // 1. Check for incoming LoRa packets from Mod 1-1 or Mod 1-2
  int packetSize = LoRa.parsePacket();
  if (packetSize) {
    String incoming = "";
    while (LoRa.available()) {
      incoming += (char)LoRa.read();
    }
    incoming.trim();

    int rssi = LoRa.packetRssi();
    float snr = LoRa.packetSnr();
    String statusText = parseStatusValue(incoming);
    bool isOccupied = (statusText == "OCCUPIED");
    long magDiff = parseDiffValue(incoming);
    if (magDiff < 0) {
      magDiff = isOccupied ? 420 : 18;
    }

    int slotId = 0;
    if (incoming.startsWith("SLOT:1")) {
      slotId = 1;
      lastSeenNode1 = now;
      node1EverConnected = true;
      node1Status = statusText;
      node1Online = true;
      sendLoRaAck(1);
    } else if (incoming.startsWith("SLOT:2")) {
      slotId = 2;
      lastSeenNode2 = now;
      node2EverConnected = true;
      node2Status = statusText;
      node2Online = true;
      sendLoRaAck(2);
    }

    // Forward parking data over nRF24L01 (up to 32 bytes)
    char nrfPayload[32];
    incoming.toCharArray(nrfPayload, sizeof(nrfPayload));
    radio.write(&nrfPayload, sizeof(nrfPayload));

    // Emit normalized JSON line over USB Serial for hardwareBridge.js
    if (slotId > 0) {
      packetCounter++;
      char jsonOut[384];
      snprintf(
        jsonOut,
        sizeof(jsonOut),
        "{\"device_id\":\"PARK-ESP32-%03d\",\"slot_id\":%d,\"slot_number\":\"A%d\",\"status\":\"%s\",\"is_occupied\":%s,\"magnetic_diff\":%ld,\"rssi\":%d,\"snr\":%.1f,\"packet_count\":%lu,\"online\":true,\"timestamp_ms\":%lu,\"nodes\":{\"1\":{\"online\":%s,\"status\":\"%s\"},\"2\":{\"online\":%s,\"status\":\"%s\"}}}",
        slotId,
        slotId,
        slotId,
        statusText.c_str(),
        isOccupied ? "true" : "false",
        magDiff,
        rssi,
        snr,
        packetCounter,
        now,
        node1Online ? "true" : "false",
        node1Status.c_str(),
        node2Online ? "true" : "false",
        node2Status.c_str()
      );
      Serial.println(jsonOut);
    }
  }

  // 2. Update Blue LED based on BOTH Node 1 and Node 2 connection state
  if (node1Online && node2Online) {
    digitalWrite(BLUE_LED, HIGH);
  } else {
    digitalWrite(BLUE_LED, LOW);
  }
}

// Helper: Send acknowledgment back to the specific sender node
void sendLoRaAck(int slotId) {
  delay(30); // Brief pause so the sender finishes switching from TX to RX mode
  LoRa.beginPacket();
  LoRa.print("ACK:" + String(slotId));
  LoRa.endPacket();
}
