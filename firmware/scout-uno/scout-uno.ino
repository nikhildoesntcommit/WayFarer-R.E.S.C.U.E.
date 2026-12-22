/*
  WayFarer S.C.O.U.T. (Arduino Uno version) — Sensor for Counting Occupants Using Transit
  Counts people walking in and out of a doorway, shows the number inside on a 16x2 LCD, and sends every crossing to the
  WayFarer R.E.S.C.U.E. app over the USB cable (Chrome or Edge: Home > S.C.O.U.T. live count > Connect by USB cable).

  Board: Arduino Uno (Tools > Board > Arduino AVR Boards > Arduino Uno). Serial: 115200 baud.

  Two settings below:
    LCD_I2C      1 if the LCD has a small board on its back with 4 pins (GND, VCC, SDA, SCL);
                 0 for a plain LCD with 16 pins (wired with a 10 kOhm potentiometer).
                 The I2C version needs the library "LiquidCrystal I2C" by Frank de Brabander (Library Manager).
    TWO_SENSORS  1 with two HC-SR04s side by side in the doorway: walking in blocks A then B, out blocks B then A.
                 0 with one HC-SR04: every person who passes is counted, and the button on pin 8 switches
                 between counting IN and counting OUT (the LCD shows OUT).

  Messages (one JSON object per line):
    {"scout":1,"id":"SCOUT-UNO","ev":"in","seq":3,"ms":5120,"occ":2,"in":3,"out":1,"cap":30}
  Commands typed on the serial line: reset | cal | cap <n> | sim in | sim out
*/

#define LCD_I2C      0
#define TWO_SENSORS  0

#if LCD_I2C
  #include <Wire.h>
  #include <LiquidCrystal_I2C.h>
  LiquidCrystal_I2C lcd(0x27, 16, 2);      // if the screen stays blank, try 0x3F here
#else
  #include <LiquidCrystal.h>
  LiquidCrystal lcd(12, 11, 5, 4, 3, 2);   // RS, E, D4, D5, D6, D7
#endif

// ---------------- pins ----------------
const uint8_t TRIG_A = 9,  ECHO_A = 10;    // sensor A: corridor side (the only sensor in one-sensor mode)
const uint8_t TRIG_B = 6,  ECHO_B = 7;     // sensor B: room side
const uint8_t BUTTON = 8;                   // one-sensor mode: IN/OUT switch (to GND, no resistor needed)
const uint8_t LED_OK = A0, LED_FULL = A1, BUZZER = A2;

// ---------------- settings ----------------
const int   DEFAULT_CAP  = 30;
const float BLOCK_RATIO  = 0.75;           // blocked when nearer than 75 % of the empty-doorway distance
const int   MAX_EMPTY_CM = 150;            // nothing echoes when empty: anything nearer than this is a person
const unsigned long CLEAR_MS = 120, STUCK_MS = 10000, HEARTBEAT_MS = 1000;

// ---------------- state ----------------
int occ = 0, nIn = 0, nOut = 0, cap = DEFAULT_CAP;
unsigned long seq = 0;
int baseA = 0, baseB = 0, lastA = 0, lastB = 0;
bool blkA = false, blkB = false;
uint8_t runA = 0, runB = 0;
char first = 0;
bool sawOther = false, obstructionReported = false;
bool countOut = false;                      // one-sensor mode: what a crossing counts as
bool lastButton = HIGH;
unsigned long clearSince = 0, blockedSince = 0, lastBeat = 0, lastButtonMs = 0;
char cmdBuf[24];
uint8_t cmdLen = 0;

// ---------------- sensing ----------------
int readCm(uint8_t trig, uint8_t echo) {
  digitalWrite(trig, LOW);  delayMicroseconds(3);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, 25000UL);
  return us == 0 ? 0 : (int)(us / 58UL);
}

bool isBlocked(int cm, int base) {
  int t = base > 0 ? (int)(base * BLOCK_RATIO) : MAX_EMPTY_CM;
  return cm > 2 && cm < t;
}

int medianOf(int* v, int n) {
  for (int i = 1; i < n; i++) { int x = v[i], j = i - 1; while (j >= 0 && v[j] > x) { v[j + 1] = v[j]; j--; } v[j + 1] = x; }
  return v[n / 2];
}

void showLines(const char* second);

void calibrate() {
  showLines("Keep door clear");
  const int N = 21;
  int a[N], b[N], na = 0, nb = 0;
  for (int i = 0; i < N; i++) {
    int x = readCm(TRIG_A, ECHO_A); delay(30);
    if (x > 0) a[na++] = x;
#if TWO_SENSORS
    int y = readCm(TRIG_B, ECHO_B); delay(30);
    if (y > 0) b[nb++] = y;
#endif
  }
  baseA = na >= 5 ? medianOf(a, na) : 0;
  baseB = nb >= 5 ? medianOf(b, nb) : 0;
  blkA = blkB = false; runA = runB = 0; first = 0; sawOther = false;
}

// ---------------- output ----------------
void sendLine(const char* ev, bool distances) {
  Serial.print(F("{\"scout\":1,\"id\":\"SCOUT-UNO\",\"ev\":\"")); Serial.print(ev);
  Serial.print(F("\",\"seq\":")); Serial.print(seq);
  Serial.print(F(",\"ms\":"));    Serial.print(millis());
  Serial.print(F(",\"occ\":"));   Serial.print(occ);
  Serial.print(F(",\"in\":"));    Serial.print(nIn);
  Serial.print(F(",\"out\":"));   Serial.print(nOut);
  Serial.print(F(",\"cap\":"));   Serial.print(cap);
  if (distances) {
    Serial.print(F(",\"dA\":")); Serial.print(lastA);
    Serial.print(F(",\"dB\":")); Serial.print(lastB);
    Serial.print(F(",\"bA\":")); Serial.print(baseA);
    Serial.print(F(",\"bB\":")); Serial.print(baseB);
  }
  Serial.println('}');
}

// Line 1 is always the name. Line 2 is given in full (16 characters), so that nothing of the last text is left behind.
void showLines(const char* second) {
  char line[17];
  snprintf(line, sizeof line, "%-16s", second);
  lcd.setCursor(0, 0); lcd.print(F("WayFarer SCOUT  "));
  lcd.setCursor(0, 1); lcd.print(line);
}

void showLcd() {
  // "People: 12      ", with OUT at the end while the button is set to count people out, or FULL at the limit
  bool full = occ >= cap;
  char line[17];
  snprintf(line, sizeof line, "People: %-4d%4s", occ, countOut ? "OUT" : full ? "FULL" : "");
  showLines(line);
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
  sendLine(in ? "in" : "out", false);
  showLcd();
  if (in && occ >= cap && before < cap) beep(3);
  else if (in && occ > cap) beep(1);
}

// ---------------- commands ----------------
void command(char* c) {
  if (!strcmp(c, "reset")) { occ = nIn = nOut = 0; seq++; sendLine("reset", false); showLcd(); }
  else if (!strcmp(c, "cal")) { calibrate(); seq++; sendLine("cal", false); showLcd(); }
  else if (!strcmp(c, "sim in")) crossing(true);
  else if (!strcmp(c, "sim out")) crossing(false);
  else if (!strncmp(c, "cap ", 4)) { int n = atoi(c + 4); if (n > 0 && n < 10000) { cap = n; seq++; sendLine("cap", false); showLcd(); } }
}

void readCommands() {
  while (Serial.available()) {
    char ch = (char)Serial.read();
    if (ch == '\n' || ch == '\r') { if (cmdLen) { cmdBuf[cmdLen] = 0; command(cmdBuf); cmdLen = 0; } }
    else if (cmdLen < sizeof(cmdBuf) - 1) cmdBuf[cmdLen++] = ch;
  }
}

// ---------------- main ----------------
void updateSensor(int cm, int base, bool& blk, uint8_t& run) {
  bool now = isBlocked(cm, base);
  if (now != blk) { if (++run >= 2) { blk = now; run = 0; } } else run = 0;
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_A, OUTPUT); pinMode(ECHO_A, INPUT);
  pinMode(TRIG_B, OUTPUT); pinMode(ECHO_B, INPUT);
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED_OK, OUTPUT); pinMode(LED_FULL, OUTPUT); pinMode(BUZZER, OUTPUT);
#if LCD_I2C
  lcd.init(); lcd.backlight();
#else
  lcd.begin(16, 2);
#endif
  showLines("Starting...");
  delay(800);
  calibrate();
  showLcd();
  sendLine("hello", false);
  beep(1);
}

void loop() {
  readCommands();
  unsigned long now = millis();

#if TWO_SENSORS
  lastA = readCm(TRIG_A, ECHO_A); updateSensor(lastA, baseA, blkA, runA);
  delay(15);
  lastB = readCm(TRIG_B, ECHO_B); updateSensor(lastB, baseB, blkB, runB);
  delay(15);
  now = millis();
  bool any = blkA || blkB;
  if (any) {
    clearSince = 0;
    if (!blockedSince) blockedSince = now;
    if (first == 0) { first = blkA && !blkB ? 'A' : (blkB && !blkA ? 'B' : 0); sawOther = false; }
    if (first == 'A' && blkB) sawOther = true;
    if (first == 'B' && blkA) sawOther = true;
    if (now - blockedSince > STUCK_MS && !obstructionReported) { obstructionReported = true; first = 0; sawOther = false; seq++; sendLine("err", false); }
  } else {
    blockedSince = 0; obstructionReported = false;
    if (first != 0) {
      if (!clearSince) clearSince = now;
      if (now - clearSince >= CLEAR_MS) { if (sawOther) crossing(first == 'A'); first = 0; sawOther = false; clearSince = 0; }
    }
  }
#else
  // one sensor: a person blocks it, then it clears; the button decides in or out
  bool b = digitalRead(BUTTON);
  if (b == LOW && lastButton == HIGH && now - lastButtonMs > 250) { countOut = !countOut; lastButtonMs = now; showLcd(); }
  lastButton = b;
  lastA = readCm(TRIG_A, ECHO_A); updateSensor(lastA, baseA, blkA, runA);
  delay(30);
  now = millis();
  if (blkA) {
    clearSince = 0;
    if (!blockedSince) blockedSince = now;
    first = 'A';
    if (now - blockedSince > STUCK_MS && !obstructionReported) { obstructionReported = true; first = 0; seq++; sendLine("err", false); }
  } else {
    blockedSince = 0; obstructionReported = false;
    if (first) {
      if (!clearSince) clearSince = now;
      if (now - clearSince >= CLEAR_MS) { crossing(!countOut); first = 0; clearSince = 0; }
    }
  }
#endif

  if (now - lastBeat >= HEARTBEAT_MS) { lastBeat = now; sendLine("hb", true); }
}
