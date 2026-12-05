#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

// ==========================================
// ALERTO-POZ BARANGAY EMERGENCY PUSH BUTTON FIRMWARE
// Hardware: ESP32 38-Pin + LA38-11M Momentary Push Button (Physical Button ONLY)
// ==========================================
// WIRING GUIDE (LA38-11M Green "NO" Block -> ESP32 38-Pin):
// - Terminal 3 (NO - Green side) -> ESP32 GND
// - Terminal 4 (NO - Green side) -> ESP32 GPIO 16 (labeled 16 / G16 / RX2)
// ==========================================

// 1. WIFI CREDENTIALS:
const char* ssid = "alerto";
const char* password = "12345678";

// 2. AUTHENTICATED DEVICE CREDENTIALS & ASSIGNED BARANGAY:
const char* deviceId = "ALERTO-BRGY-BUNEG-01";
const char* secretToken = "brgy_buneg_secret_key_123";
const char* assignedBarangay = "Buneg";

// 3. BACKEND API ENDPOINTS:
const String baseServerUrl = "https://alerto-poz.onrender.com";
const String triggerUrl = baseServerUrl + "/api/hardware/trigger";
const String heartbeatUrl = baseServerUrl + "/api/hardware/heartbeat";

// ==========================================
// STRICT SINGLE-PRESS LATCH & DEBOUNCE STATE MACHINE
// ==========================================
const int buttonPin = 16; // GPIO 16 (INPUT_PULLUP: HIGH = Released, LOW = Pressed)

bool isButtonLatched = false;          // True while button is held down; prevents repeat triggers
int lastRawReading = HIGH;             // Last raw GPIO reading
int stableState = HIGH;                // Debounced stable GPIO state
unsigned long lastDebounceTime = 0;    // Timestamp of last raw pin change
const unsigned long debounceDelay = 50; // 50ms debounce filter

unsigned long pressSequence = 0;       // Monotonic press counter per boot
unsigned long lastHeartbeatTime = 0;
const unsigned long heartbeatInterval = 30000; // 30s heartbeat for Online/Offline status

void sendHeartbeat();
void sendButtonEventToBackend();

void setup() {
  Serial.begin(115200);
  pinMode(buttonPin, INPUT_PULLUP);

  // Read initial pin state so booting while held does not false-trigger
  stableState = digitalRead(buttonPin);
  lastRawReading = stableState;
  if (stableState == LOW) {
    isButtonLatched = true;
  }

  WiFi.begin(ssid, password);
  Serial.println("==========================================");
  Serial.println("ALERTO-POZ Barangay Push Button Booting...");
  Serial.print("Device ID: ");
  Serial.println(deviceId);
  Serial.print("Assigned Barangay: ");
  Serial.println(assignedBarangay);
  Serial.print("Connecting to WiFi: ");
  Serial.println(ssid);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("\nConnected to WiFi!");
  Serial.print("ESP32 IP Address: ");
  Serial.println(WiFi.localIP());

  // Register initial connection heartbeat
  sendHeartbeat();
  lastHeartbeatTime = millis();
  Serial.println("Ready. Waiting for physical button press on GPIO 16...");
}

void loop() {
  int currentReading = digitalRead(buttonPin);

  // Reset debounce timer if raw reading changed
  if (currentReading != lastRawReading) {
    lastDebounceTime = millis();
  }

  // State has been stable for > debounceDelay (50ms)
  if ((millis() - lastDebounceTime) >= debounceDelay) {
    if (currentReading != stableState) {
      stableState = currentReading;

      // FALLING EDGE (HIGH -> LOW): Button newly pressed
      if (stableState == LOW && !isButtonLatched) {
        isButtonLatched = true; // Lock latch until button is physically released
        pressSequence++;
        Serial.println("\n[BUTTON EVENT] Physical Push Button Pressed (1 event triggered)");
        sendButtonEventToBackend();
      }
      // RISING EDGE (LOW -> HIGH): Button physically released
      else if (stableState == HIGH && isButtonLatched) {
        isButtonLatched = false; // Re-arm button for next press
        Serial.println("[BUTTON RELEASED] Button released and re-armed for next press.");
      }
    }
  }

  lastRawReading = currentReading;

  // Periodic heartbeat every 30 seconds to report Online status to Barangay Dashboard
  if (millis() - lastHeartbeatTime >= heartbeatInterval) {
    lastHeartbeatTime = millis();
    sendHeartbeat();
  }
}

void sendButtonEventToBackend() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[ERROR] WiFi Disconnected. Cannot send button event.");
    return;
  }

  WiFiClientSecure client;
  client.setInsecure(); // Allow HTTPS connection to Render without bundling root CA

  HTTPClient http;
  http.setTimeout(15000);
  if (!http.begin(client, triggerUrl)) {
    Serial.println("[ERROR] Failed to initialize HTTPS connection.");
    return;
  }
  http.addHeader("Content-Type", "application/json");

  String eventNonce = String(deviceId) + "-" + String(millis()) + "-" + String(pressSequence);
  String payload = String("{") +
    "\"device_id\":\"" + deviceId + "\"," +
    "\"secret_token\":\"" + secretToken + "\"," +
    "\"barangay\":\"" + assignedBarangay + "\"," +
    "\"event_nonce\":\"" + eventNonce + "\"," +
    "\"press_sequence\":" + String(pressSequence) +
  "}";

  int httpResponseCode = http.POST(payload);
  if (httpResponseCode > 0) {
    Serial.print("[OK] Button Event delivered to backend. HTTP ");
    Serial.println(httpResponseCode);
    Serial.println("Response: " + http.getString());
  } else {
    Serial.print("[ERROR] HTTP POST failed: ");
    Serial.println(httpResponseCode);
  }
  http.end();
}

void sendHeartbeat() {
  if (WiFi.status() != WL_CONNECTED) return;

  WiFiClientSecure client;
  client.setInsecure();

  HTTPClient http;
  http.setTimeout(10000);
  if (!http.begin(client, heartbeatUrl)) return;
  http.addHeader("Content-Type", "application/json");

  String payload = String("{") +
    "\"device_id\":\"" + deviceId + "\"," +
    "\"secret_token\":\"" + secretToken + "\"," +
    "\"barangay\":\"" + assignedBarangay + "\"" +
  "}";

  http.POST(payload);
  http.end();
}

