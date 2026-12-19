# WayFarer S.C.O.U.T.

**Sensor for Counting Occupants Using Transit**: the physical part of WayFarer R.E.S.C.U.E. Two ultrasonic sensors
across a doorway tell which way each person walks. The live head count goes to the app, which works out how long the
room would take to empty right now, the largest crowd that still gets out within a target time, and, during a drill,
how fast people really passed the door compared with what the model assumes.

<img src="../../docs/images/scout-wiring.svg" alt="Wiring diagram of S.C.O.U.T." width="760">

## Parts

| Part | How many | Notes |
|---|---|---|
| NodeMCU 1.0 (ESP-12E, ESP8266) board | 1 | the one with a CH340 or CP2102 USB chip |
| HC-SR04 ultrasonic distance sensor | 2 | about ₹70–150 each online (Robocraze listed ₹73 on 19 Dec 2026) |
| 1 kΩ resistor | 2 | echo dividers |
| 2 kΩ resistor (or two 1 kΩ in series) | 2 | echo dividers |
| Green LED + red LED, 220 Ω resistor each | 1 + 1 | optional: room OK / room full |
| Active buzzer (5 V or 3.3 V) | 1 | optional: beeps when the room reaches capacity |
| Breadboard and jumper wires | | |
| Micro-USB cable | 1 | power and data |
| Door-frame model (cardboard, wood offcuts) | 1 | for the exhibition table: about 60 cm high, 45 cm wide |

## Wiring

The HC-SR04 runs on 5 V and its ECHO pin outputs 5 V, but the ESP8266's pins take only 3.3 V. Each ECHO therefore goes
through a divider: ECHO → 1 kΩ → ESP pin, and ESP pin → 2 kΩ → GND (5 V × 2/3 = 3.3 V).

| From | To |
|---|---|
| Both sensors VCC | NodeMCU **VU** (or Vin: 5 V from USB) |
| Both sensors GND | NodeMCU **GND** |
| Sensor A (outer, corridor side) TRIG | **D5** |
| Sensor A ECHO | 1 kΩ → **D6**; D6 → 2 kΩ → GND |
| Sensor B (inner, room side) TRIG | **D7** |
| Sensor B ECHO | 1 kΩ → **D2**; D2 → 2 kΩ → GND |
| Green LED (+) via 220 Ω | **D1** |
| Red LED (+) via 220 Ω | **D0** |
| Buzzer (+) | **D8** |
| LEDs (−), buzzer (−) | GND |

Mount both sensors on the same side of the door frame at waist height (about 1 m on a real door, about 25 cm on the
table model), pointing straight across the opening, **15–20 cm apart** along the direction of walking. Sensor A is on
the corridor side, sensor B on the room side. Walking in blocks A then B; walking out blocks B then A.

## Putting the firmware on the board

1. Arduino IDE 2 → Settings → *Additional boards manager URLs*:
   `https://arduino.esp8266.com/stable/package_esp8266com_index.json`
2. Boards Manager → install **esp8266 by ESP8266 Community** (3.1.x).
3. Open `scout.ino`. Tools → Board → esp8266 → **NodeMCU 1.0 (ESP-12E Module)**; Tools → Port → the `usbserial` port.
4. Upload. If it stops at *Connecting…* and then says *Timed out waiting for packet header*, hold the board's
   **FLASH** button while it connects, and let go when it starts *Writing*.
5. Keep the doorway clear for two seconds after power-on: the sensors measure the empty doorway (calibration). Send
   `cal` (or press *Re-calibrate* in the app) to measure it again.

No extra libraries are needed: Wi-Fi and the web server are part of the ESP8266 core.

## Using it with the app

* **USB (main way, works offline):** open the app in Chrome or Edge on the laptop → *S.C.O.U.T. live count* → *Connect
  by USB cable* → pick the `usbserial` / CH340 port. Safari and Firefox cannot open USB devices.
* **Wi-Fi:** the board makes its own network, **WayFarer-SCOUT** (password `scout2027`). A phone on that network can
  open **http://192.168.4.1** for a live count. The app reads the board over Wi-Fi only when the app itself is served over
  `http://` (for example `npm run preview` on the laptop), because browsers block an `https://` page from reading an
  `http://` device.
* **No hardware or something fails:** *Use the practice device* in the app. It behaves like the real board; the I and O
  keys (or the + in / − out buttons) add a person.

## What it sends

One JSON object per line at 115200 baud (and the latest state plus the last 20 events at `/status`):

```json
{"scout":1,"id":"SCOUT-1","ev":"in","seq":12,"ms":53120,"occ":7,"in":10,"out":3,"cap":30}
```

`ev` is `in`, `out`, `hb` (heartbeat, once a second, with `dA`/`dB` distances and `bA`/`bB` calibration in cm), `hello`,
`reset`, `cal`, `cap` or `err`. The parser is `src/scout/protocol.ts` and its tests are in `src/scout/__tests__`.

Commands (a line on the serial port, or `http://192.168.4.1/cmd?c=…`): `reset`, `cal`, `cap <n>`, `sim in`, `sim out`.

## Limits, stated plainly

* Two people walking through **side by side** count as one; one person **in a doorway that is too wide** for the
  sensors to see across may be missed. A single-file doorway of about 0.9 m is right.
* Soft clothing and odd angles can weaken the echo. Check the count by hand against a known number of people before
  quoting it.
* The count is the people who **crossed this door**. People who were already inside when it was switched on, or who
  use another door, are not known to it: reset the count when the room is empty.
