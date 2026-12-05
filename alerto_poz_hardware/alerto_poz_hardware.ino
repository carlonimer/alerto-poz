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
const char* ssid = "pusong bato";
const char* password = "Ryzenn999";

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

  Serial.println("==========================================");
  Serial.println("ALERTO-POZ Barangay Push Button Booting...");
  Serial.print("Device ID: ");
  Serial.println(deviceId);
  Serial.print("Assigned Barangay: ");
  Serial.println(assignedBarangay);

  // Print exact Wi-Fi disconnect reason codes for easy debugging
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    uint8_t reason = info.wifi_sta_disconnected.reason;
    Serial.print("\n[WIFI DISCONNECT] Reason code = ");
    Serial.print(reason);
    if (reason == 15 || reason == 205) Serial.print(" (4-Way Handshake Timeout — check password or WPA2/WPA3)");
    else if (reason == 202 || reason == 2 || reason == 204) Serial.print(" (Auth Fail — check password / switch hotspot to WPA2 Personal)");
    else if (reason == 201) Serial.print(" (No AP Found)");
    Serial.println();
  }, WiFiEvent_t::ARDUINO_EVENT_WIFI_STA_DISCONNECTED);

  // Clean STA Wi-Fi init (fixes ESP32 Core 3.x/4.x & USB-C clone auth timeouts)
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(true, true);
  delay(200);
  WiFi.setSleep(false);

  // Scan visible 2.4GHz Wi-Fi networks so we can verify SSID & encryption immediately
  Serial.println("Scanning 2.4GHz WiFi networks...");
  int n = WiFi.scanNetworks();
  bool targetFound = false;
  if (n <= 0) {
    Serial.println("[WARN] No 2.4GHz WiFi networks detected!");
  } else {
    Serial.print("Found ");
    Serial.print(n);
    Serial.println(" 2.4GHz network(s):");
    for (int i = 0; i < n; i++) {
      String foundSsid = WiFi.SSID(i);
      Serial.print("  - \"");
      Serial.print(foundSsid);
      Serial.print("\" (RSSI: ");
      Serial.print(WiFi.RSSI(i));
      Serial.print(" dBm, Ch: ");
      Serial.print(WiFi.channel(i));
      Serial.print(", Enc: ");
      Serial.print(WiFi.encryptionType(i));
      Serial.println(")");
      if (foundSsid == String(ssid)) {
        targetFound = true;
      }
    }
  }
  if (!targetFound) {
    Serial.print("[WARN] Target SSID \"");
    Serial.print(ssid);
    Serial.println("\" NOT found in 2.4GHz scan! Check hotspot 2.4GHz band or exact spelling.");
  }

  Serial.print("Connecting to WiFi: ");
  Serial.println(ssid);
  WiFi.begin(ssid, password);
  // IMPORTANT: On ESP32 Core 3.x/4.x, setTxPower MUST be called AFTER WiFi.begin()
  // Lowering TX power to 8.5 dBm fixes status=6 auth drops on USB-C ESP-32S clones
  WiFi.setTxPower(WIFI_POWER_8_5dBm);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
    attempts++;
    if (attempts % 20 == 0) {
      Serial.print(" [status=");
      Serial.print(WiFi.status());
      Serial.println(" — retrying]");
      WiFi.disconnect();
      delay(200);
      WiFi.begin(ssid, password);
      WiFi.setTxPower(WIFI_POWER_8_5dBm);
    }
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

