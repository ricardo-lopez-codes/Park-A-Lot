/*
 * SmartPark Chennai — ESP32 LoRa Transmitter Node (Module 1-1 / Module 1-2)
 * -------------------------------------------------------------------------
 * Hardware:
 *   - QMC5883L 3-Axis Magnetometer (I2C: SDA = GPIO 21, SCL = GPIO 22)
 *   - LoRa Ra-02 433MHz (SS = GPIO 5, RST = GPIO 14, DIO0 = GPIO 26)
 *   - Onboard Blue LED = GPIO 2
 */

#include <SPI.h>
#include <LoRa.h>
#include <Wire.h>
#include <QMC5883LCompass.h>

// --- CHANGE THIS FOR EACH NODE (1 for Mod 1-1 / Slot A1, 2 for Mod 1-2 / Slot A2) ---
#define SLOT_ID 1

// Onboard Blue LED on ESP32 NodeMCU
#define BLUE_LED  2

// LoRa Ra-02 Pins (ESP32 NodeMCU)
#define LORA_SS   5
#define LORA_RST  14
#define LORA_DIO0 26

QMC5883LCompass compass;

// Baseline magnetic field values
long baseX = 0, baseY = 0, baseZ = 0;
const int CAR_THRESHOLD = 350; // Adjust if needed based on vehicle distance

void setup() {
  Serial.begin(115200);
  while (!Serial);

  // Setup onboard Blue LED (starts OFF)
  pinMode(BLUE_LED, OUTPUT);
  digitalWrite(BLUE_LED, LOW);

  // 1. Initialize I2C & Magnetometer (SDA = 21, SCL = 22)
  Wire.begin(21, 22);
  compass.init();

  Serial.println("Calibrating empty parking slot... Keep metal away!");
  delay(2000);
  for (int i = 0; i < 20; i++) {
    compass.read();
    baseX += compass.getX();
    baseY += compass.getY();
    baseZ += compass.getZ();
    delay(50);
  }
  baseX /= 20;
  baseY /= 20;
  baseZ /= 20;
  Serial.println("Calibration complete.");

  // 2. Initialize LoRa Ra-02 (433 MHz)
  LoRa.setPins(LORA_SS, LORA_RST, LORA_DIO0);
  if (!LoRa.begin(433E6)) {
    Serial.println("Starting LoRa failed! Check wiring and antenna.");
    while (1);
  }
  LoRa.setSyncWord(0xF3);
  Serial.print("Module 1-");
  Serial.print(SLOT_ID);
  Serial.println(" Ready!");
}

void loop() {
  // 1. Read Magnetometer
  compass.read();
  int x = compass.getX();
  int y = compass.getY();
  int z = compass.getZ();

  long diff = abs(x - baseX) + abs(y - baseY) + abs(z - baseZ);
  bool isOccupied = (diff > CAR_THRESHOLD);

  String statusText = isOccupied ? "OCCUPIED" : "FREE";
  String packet = "SLOT:" + String(SLOT_ID) + ",STATUS:" + statusText + ",DIFF:" + String(diff);

  // 2. Transmit Packet to Module 2
  Serial.print("Sending -> ");
  Serial.println(packet);

  LoRa.beginPacket();
  LoRa.print(packet);
  LoRa.endPacket();

  // 3. Wait up to 1 second for ACK from Module 2
  bool connectedToReceiver = false;
  String expectedAck = "ACK:" + String(SLOT_ID);
  unsigned long waitStart = millis();

  while (millis() - waitStart < 1000) {
    int packetSize = LoRa.parsePacket();
    if (packetSize) {
      String reply = "";
      while (LoRa.available()) {
        reply += (char)LoRa.read();
      }
      reply.trim();

      if (reply == expectedAck) {
        connectedToReceiver = true;
        break;
      }
    }
  }

  // 4. Update Blue LED based on connection status
  if (connectedToReceiver) {
    digitalWrite(BLUE_LED, HIGH);
    Serial.println("  -> Connected to Module 2 (Blue LED ON)");
  } else {
    digitalWrite(BLUE_LED, LOW);
    Serial.println("  -> No reply from Module 2 (Blue LED OFF)");
  }

  // Stagger loop delay so Mod 1-1 and Mod 1-2 don't transmit at the exact same instant
  delay(2500 + (SLOT_ID * 600));
}
