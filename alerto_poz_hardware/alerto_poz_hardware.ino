#include <WiFi.h>
#include <HTTPClient.h>

// ==========================================
// ALERTO-POZ HARDWARE CONFIGURATION
// (ESP32 38-Pin + LA38-11M Momentary Push Button)
// ==========================================
// WIRING GUIDE (LA38-11M Green "NO" Block -> ESP32 38-Pin):
// - Terminal 3 (NO - Green side) -> ESP32 GND
// - Terminal 4 (NO - Green side) -> ESP32 GPIO 16 (labeled 16 / G16 / RX2)
// ==========================================

// 1. PALITAN ITO NG WIFI NAME AT PASSWORD NIYO:
const char* ssid = "alerto";
const char* password = "12345678";

// 2. BARANGAY NA NAKA-ASSIGN SA BUTTON NA ITO:
const char* barangayName = "Buneg";

// 3. PALITAN ITO NG URL NG NODE.JS BACKEND MO:
// Halimbawa: "https://alerto-poz.onrender.com/api/hardware/trigger"
const String serverName = "https://alerto-poz.onrender.com/api/hardware/trigger";

// ==========================================

const int buttonPin = 16; // GPIO 16 (nakatatak na 16, G16, o RX2 sa ESP32 38-Pin)
int buttonState = HIGH;      // current state of the button
int lastButtonState = HIGH;  // previous state of the button

// Debounce variables to prevent accidental double-clicks
unsigned long lastDebounceTime = 0;  
unsigned long debounceDelay = 50;

void setup() {
  Serial.begin(115200);
  
  // Gamitin ang internal PULLUP resistor ng ESP32 para sa GPIO 16 (hindi na kailangan ng resistor)
  pinMode(buttonPin, INPUT_PULLUP);

  // Connect to Wi-Fi
  WiFi.begin(ssid, password);
  Serial.println("ALERTO-POZ Barangay Hardware System Booting...");
  Serial.print("Assigned Barangay: ");
  Serial.println(barangayName);
  Serial.print("Connecting to WiFi: ");
  Serial.println(ssid);
  
  while(WiFi.status() != WL_CONNECTED) { 
    delay(500);
    Serial.print(".");
  }
  
  Serial.println("\n✅ Connected to WiFi!");
  Serial.print("IP Address: ");
  Serial.println(WiFi.localIP());
  Serial.println("Ready to trigger alerts.");
}

void loop() {
  int reading = digitalRead(buttonPin);

  // Kapag naramdaman na napindot (LOW) at hindi ito yung nakaraang state
  if (reading == LOW && lastButtonState == HIGH) {
    delay(50); // Mabilis na anti-bounce
    
    // I-check ulit kung nakadiin pa rin pagkatapos ng 50ms
    if (digitalRead(buttonPin) == LOW) {
      Serial.println("\n🚨🚨🚨 BUTTON PRESSED! 🚨🚨🚨");
      Serial.println("Sending Emergency Alert to ALERTO-POZ Server...");
      
      // I-send sa backend
      sendAlertToBackend();
      
      // 5 Seconds cooldown para hindi mag-spam ng alert kahit nakadiin
      delay(5000); 
      Serial.println("\nSystem Ready.");
    }
  }

  lastButtonState = reading;
}

void sendAlertToBackend() {
  if (WiFi.status() == WL_CONNECTED) {
    HTTPClient http;
    
    // Simulan ang HTTP connection
    http.begin(serverName);
    http.addHeader("Content-Type", "application/json");

    // Payload (Kung ano ang ipapadala natin sa server)
    String httpRequestData = String("{\"device_id\":\"ALERTO-DEMO-01\",\"secret_token\":\"demo_secret_key_123\",\"barangay\":\"") + barangayName + "\",\"type\":\"Barangay Hardware Button\"}";           

    // I-send ang POST request
    int httpResponseCode = http.POST(httpRequestData);

    if (httpResponseCode > 0) {
      Serial.print("✅ Server Received Alert! HTTP Response code: ");
      Serial.println(httpResponseCode);
      
      String payload = http.getString();
      Serial.println("Server Reply: " + payload);
    } else {
      Serial.print("❌ Failed to reach server. Error code: ");
      Serial.println(httpResponseCode);
      Serial.println("Check if your backend is running and the IP is correct.");
    }
    
    // Tapusin ang connection
    http.end();
  } else {
    Serial.println("❌ WiFi Disconnected. Cannot send alert.");
  }
}

