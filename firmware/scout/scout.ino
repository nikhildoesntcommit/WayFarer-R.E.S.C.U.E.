/*
  WayFarer S.C.O.U.T. — Sensor for Counting Occupants Using Transit
  A doorway people counter for the WayFarer R.E.S.C.U.E. evacuation simulator.

  Board : NodeMCU 1.0 (ESP-12E), ESP8266 core 3.x  (Tools > Board > esp8266 > NodeMCU 1.0 (ESP-12E Module))
  Parts : 2 x HC-SR04 ultrasonic sensors, 2 x (1 kOhm + 2 kOhm) dividers for the echo lines,
          optional green LED + red LED (each with 220 Ohm) and an active buzzer.

  How it counts
    Sensor A looks across the OUTER half of the doorway (corridor side), sensor B across the INNER half (room side),
    about 15 cm apart along the direction of walking. A person walking IN blocks A first and then B; walking OUT, B
    first and then A. A crossing is counted only when the second sensor has also been blocked and both are clear again,
    so a person who looks in and turns back is not counted.

  What it sends (one JSON object per line; see src/scout/protocol.ts in the app)
    USB serial, 115200 baud: every crossing at once, and a heartbeat every second.
    Wi-Fi: it makes its own network "WayFarer-SCOUT" (password below). On it:
      http://192.168.4.1/        a live page for any phone
      http://192.168.4.1/status  the latest state and recent crossings, for the app
      http://192.168.4.1/cmd?c=  a command (below)
  Commands (serial line or /cmd?c=):  reset | cal | cap <n> | sim in | sim out
*/

#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>

// ---------------- settings you may change ----------------
const char* DEVICE_ID     = "SCOUT-1";
const char* AP_SSID       = "WayFarer-SCOUT";
const char* AP_PASSWORD   = "scout2027";   // at least 8 characters, or "" for an open network
const int   DEFAULT_CAP   = 30;            // people; the app can send a better number ("cap <n>")
const float BLOCK_RATIO   = 0.75;          // blocked when nearer than 75 % of the empty-doorway distance
const int   MAX_EMPTY_CM  = 150;           // if nothing echoes when empty, treat anything nearer than this as a person
const unsigned long CLEAR_MS    = 120;     // both sensors must stay clear this long to finish a crossing
const unsigned long STUCK_MS    = 10000;   // a sensor blocked this long is an obstruction, not a person
const unsigned long HEARTBEAT_MS = 1000;

// ---------------- pins (NodeMCU labels) ----------------
const uint8_t TRIG_A = D5, ECHO_A = D6;    // outer sensor
const uint8_t TRIG_B = D7, ECHO_B = D2;    // inner sensor
const uint8_t LED_OK = D1, LED_FULL = D0, BUZZER = D8;
const uint8_t LED_BUILTIN_PIN = D4;        // the blue LED on the ESP-12E module (on when LOW)

// ---------------- state ----------------
ESP8266WebServer server(80);
int occ = 0, nIn = 0, nOut = 0, cap = DEFAULT_CAP;
unsigned long seq = 0;
int baseA = 0, baseB = 0, lastA = 0, lastB = 0;
bool blkA = false, blkB = false;           // debounced
uint8_t runA = 0, runB = 0;                // consecutive samples disagreeing with the debounced state
char first = 0;                            // 'A' or 'B': which sensor started the current crossing, 0 = none
bool sawOther = false;
unsigned long clearSince = 0, blockedSince = 0, lastBeat = 0, ledOffAt = 0;
bool obstructionReported = false;

const int RECENT = 20;
String recent[RECENT];
int recentHead = 0, recentCount = 0;

// ---------------- sensing ----------------
int readCm(uint8_t trig, uint8_t echo) {
  digitalWrite(trig, LOW);  delayMicroseconds(3);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, 25000UL);  // ~4 m; 0 = no echo
  return us == 0 ? 0 : (int)(us / 58UL);
}

int threshold(int base) {
  return base > 0 ? (int)(base * BLOCK_RATIO) : MAX_EMPTY_CM;
}

bool isBlocked(int cm, int base) {
  return cm > 2 && cm < threshold(base);
}

int medianOf(int* v, int n) {
  for (int i = 1; i < n; i++) { int x = v[i], j = i - 1; while (j >= 0 && v[j] > x) { v[j + 1] = v[j]; j--; } v[j + 1] = x; }
  return v[n / 2];
}

// Learns how far each sensor sees across the empty doorway. Keep the doorway clear for about two seconds.
void calibrate() {
  const int N = 21;
  int a[N], b[N], na = 0, nb = 0;
  for (int i = 0; i < N; i++) {
    int x = readCm(TRIG_A, ECHO_A); delay(30);
    int y = readCm(TRIG_B, ECHO_B); delay(30);
    if (x > 0) a[na++] = x;
    if (y > 0) b[nb++] = y;
    yield();
  }
  baseA = na >= 5 ? medianOf(a, na) : 0;
  baseB = nb >= 5 ? medianOf(b, nb) : 0;
  blkA = blkB = false; runA = runB = 0; first = 0; sawOther = false;
}

// ---------------- messages ----------------
String line(const char* ev, bool withDistances) {
  String s = "{\"scout\":1,\"id\":\"";
  s += DEVICE_ID; s += "\",\"ev\":\""; s += ev;
  s += "\",\"seq\":"; s += seq;
  s += ",\"ms\":"; s += millis();
  s += ",\"occ\":"; s += occ;
  s += ",\"in\":"; s += nIn;
  s += ",\"out\":"; s += nOut;
  s += ",\"cap\":"; s += cap;
  if (withDistances) {
    s += ",\"dA\":"; s += lastA; s += ",\"dB\":"; s += lastB;
    s += ",\"bA\":"; s += baseA; s += ",\"bB\":"; s += baseB;
  }
  s += "}";
  return s;
}

void emit(const char* ev, bool keep) {
  String s = line(ev, !keep);
  Serial.println(s);
  if (keep) { recent[recentHead] = s; recentHead = (recentHead + 1) % RECENT; if (recentCount < RECENT) recentCount++; }
}

void showFullness() {
  bool full = occ >= cap;
  digitalWrite(LED_OK, full ? LOW : HIGH);
  digitalWrite(LED_FULL, full ? HIGH : LOW);
}

void beep(int times) {
  for (int i = 0; i < times; i++) { digitalWrite(BUZZER, HIGH); delay(70); digitalWrite(BUZZER, LOW); if (i + 1 < times) delay(70); }
}

void crossing(bool in) {
  int before = occ;
  seq++;
  if (in) { occ++; nIn++; } else { if (occ > 0) occ--; nOut++; }
  emit(in ? "in" : "out", true);
  digitalWrite(LED_BUILTIN_PIN, LOW); ledOffAt = millis() + 150;
  bool wasFull = before >= cap;
  showFullness();
  if (in && occ >= cap && !wasFull) beep(3);       // the room has just reached capacity
  else if (in && occ > cap) beep(1);
}

// ---------------- commands ----------------
String command(String c) {
  c.trim();
  if (c == "reset") { occ = nIn = nOut = 0; seq++; emit("reset", true); showFullness(); return "ok"; }
  if (c == "cal")   { calibrate(); seq++; emit("cal", true); return "ok"; }
  if (c == "sim in")  { crossing(true);  return "ok"; }
  if (c == "sim out") { crossing(false); return "ok"; }
  if (c.startsWith("cap ")) {
    int n = c.substring(4).toInt();
    if (n > 0 && n < 10000) { cap = n; seq++; emit("cap", true); showFullness(); return "ok"; }
  }
  return "unknown command";
}

// ---------------- web ----------------
const char PAGE[] PROGMEM = R"HTML(<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>WayFarer S.C.O.U.T.</title><style>
body{margin:0;font-family:system-ui,sans-serif;background:#0b1220;color:#fff;text-align:center}
header{background:#0b1220;border-bottom:6px solid #ffc20e;padding:12px;font-weight:700;letter-spacing:.05em}
#n{font:700 34vw/1 ui-monospace,monospace;margin-top:4vh}#l{font-size:1.3rem}
#io{margin:12px;font-family:ui-monospace,monospace;color:#cfd6df}#v{margin:14px auto;padding:8px;max-width:22em;font-weight:700;border-radius:4px}
.ok{background:#0b7a3b}.full{background:#d01030}button{font-size:1.1rem;margin:6px;padding:10px 16px;border-radius:4px;border:2px solid #fff;background:none;color:#fff}
small{color:#8b94a1}</style></head><body><header>WAYFARER S.C.O.U.T. &middot; LIVE DOORWAY COUNT</header>
<div id="n">-</div><div id="l">people inside</div><div id="io"></div><div id="v"></div>
<button onclick="c('sim in')">+ in</button><button onclick="c('sim out')">&minus; out</button><button onclick="if(confirm('Reset to zero?'))c('reset')">Reset</button>
<p><small>The full evacuation model runs in the WayFarer R.E.S.C.U.E. app.</small></p>
<script>
function show(t){var s=t.split('\n')[0];try{var o=JSON.parse(s);document.getElementById('n').textContent=o.occ;
document.getElementById('io').textContent='\u25B2 '+o.in+' in   \u25BC '+o.out+' out   capacity '+o.cap;
var v=document.getElementById('v');v.className=o.occ>=o.cap?'full':'ok';v.textContent=o.occ>=o.cap?'FULL: no one else should come in':(o.cap-o.occ)+' more can come in';}catch(e){}}
function poll(){fetch('/status',{cache:'no-store'}).then(function(r){return r.text()}).then(show).catch(function(){}).finally(function(){setTimeout(poll,700)})}
function c(x){fetch('/cmd?c='+encodeURIComponent(x)).then(function(r){return r.text()}).then(show)}
poll();</script></body></html>)HTML";

void cors() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
  server.sendHeader("Cache-Control", "no-store");
}

String statusText() {
  String s = line("hb", true);
  s += "\n";
  for (int k = 0; k < recentCount; k++) {
    int i = (recentHead - recentCount + k + RECENT) % RECENT;
    s += recent[i]; s += "\n";
  }
  return s;
}

void setupWeb() {
  server.on("/", HTTP_GET, []() { server.send_P(200, "text/html", PAGE); });
  server.on("/status", HTTP_GET, []() { cors(); server.send(200, "text/plain", statusText()); });
  server.on("/cmd", HTTP_GET, []() { cors(); String r = command(server.arg("c")); server.send(r == "ok" ? 200 : 400, "text/plain", statusText()); });
  server.onNotFound([]() {
    if (server.method() == HTTP_OPTIONS) { cors(); server.sendHeader("Access-Control-Allow-Methods", "GET"); server.send(204); return; }
    server.send(404, "text/plain", "not found");
  });
  server.begin();
}

// ---------------- main ----------------
String serialBuf;

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_A, OUTPUT); pinMode(ECHO_A, INPUT);
  pinMode(TRIG_B, OUTPUT); pinMode(ECHO_B, INPUT);
  pinMode(LED_OK, OUTPUT); pinMode(LED_FULL, OUTPUT); pinMode(BUZZER, OUTPUT); pinMode(LED_BUILTIN_PIN, OUTPUT);
  digitalWrite(BUZZER, LOW); digitalWrite(LED_BUILTIN_PIN, HIGH);
  delay(300);
  Serial.println();
  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, strlen(AP_PASSWORD) >= 8 ? AP_PASSWORD : nullptr);
  setupWeb();
  calibrate();
  showFullness();
  emit("hello", true);
  beep(1);
}

void updateSensor(int cm, int base, bool& blk, uint8_t& run) {
  bool now = isBlocked(cm, base);
  if (now != blk) { if (++run >= 2) { blk = now; run = 0; } } else run = 0;   // two samples in a row to change
}

void loop() {
  server.handleClient();

  // commands on the serial line
  while (Serial.available()) {
    char ch = (char)Serial.read();
    if (ch == '\n' || ch == '\r') { if (serialBuf.length()) { command(serialBuf); serialBuf = ""; } }
    else if (serialBuf.length() < 40) serialBuf += ch;
  }

  // one sensor at a time, so neither hears the other's echo
  lastA = readCm(TRIG_A, ECHO_A); updateSensor(lastA, baseA, blkA, runA);
  delay(15);
  lastB = readCm(TRIG_B, ECHO_B); updateSensor(lastB, baseB, blkB, runB);
  delay(15);

  unsigned long now = millis();
  bool any = blkA || blkB;

  if (any) {
    clearSince = 0;
    if (!blockedSince) blockedSince = now;
    if (first == 0) { first = blkA && !blkB ? 'A' : (blkB && !blkA ? 'B' : 0); sawOther = false; }
    if (first == 'A' && blkB) sawOther = true;
    if (first == 'B' && blkA) sawOther = true;
    if (now - blockedSince > STUCK_MS && !obstructionReported) {
      seq++; String s = line("err", false); s.remove(s.length() - 1); s += ",\"msg\":\"doorway blocked for 10 s\"}"; Serial.println(s);
      obstructionReported = true; first = 0; sawOther = false;
    }
  } else {
    blockedSince = 0; obstructionReported = false;
    if (first != 0) {
      if (!clearSince) clearSince = now;
      if (now - clearSince >= CLEAR_MS) {
        if (sawOther) crossing(first == 'A');      // A then B = in; B then A = out
        first = 0; sawOther = false; clearSince = 0;
      }
    }
  }

  if (now - lastBeat >= HEARTBEAT_MS) { lastBeat = now; emit("hb", false); }
  if (ledOffAt && now > ledOffAt) { digitalWrite(LED_BUILTIN_PIN, HIGH); ledOffAt = 0; }
}
