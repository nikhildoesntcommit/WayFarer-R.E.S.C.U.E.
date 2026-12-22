# S.C.O.U.T. on an Arduino Uno with a 16x2 LCD

The Uno version counts people through a doorway with HC-SR04 ultrasonic sensors, shows the count on a 16x2 LCD,
and sends every crossing to the WayFarer app over the USB cable (Chrome or Edge on the laptop:
Home > S.C.O.U.T. live count > Connect by USB cable). The S.C.O.U.T. page has a short version of this guide, with a drawing.

On a battery (a USB power bank in the USB socket, or a 9 V battery to the round power jack), away from the laptop,
the count is on the LCD: open the S.C.O.U.T. page in the app and type it in with **Type the count**. That works in
any browser, phones included.

## Two settings at the top of `scout-uno.ino`

- `LCD_I2C 1` if the LCD has a small board soldered on its back with 4 pins (GND, VCC, SDA, SCL).
  `LCD_I2C 0` for a plain LCD with 16 pins.
- `TWO_SENSORS 1` with two HC-SR04s side by side across the doorway (direction is automatic).
  `TWO_SENSORS 0` with one HC-SR04: every person is counted, and a push button switches between counting IN and OUT.

## Wiring

Unplug the USB cable while wiring. Use the breadboard's two long side rails: Uno **5V** to the red rail, Uno **GND** to the blue rail.

### Sensor A (corridor side, or the only sensor)
| HC-SR04 | Uno |
|---|---|
| VCC | 5V rail |
| TRIG | pin 9 |
| ECHO | pin 10 |
| GND | GND rail |

### Sensor B (room side, only with two sensors)
| HC-SR04 | Uno |
|---|---|
| VCC | 5V rail |
| TRIG | pin 6 |
| ECHO | pin 7 |
| GND | GND rail |

The Uno runs at 5 V, so the sensors connect straight to it.

### LCD with an I2C board (4 pins)
| LCD board | Uno |
|---|---|
| GND | GND rail |
| VCC | 5V rail |
| SDA | A4 |
| SCL | A5 |

Turn the small blue screw on the back if the letters are invisible. If the screen lights but shows nothing, change `0x27` to `0x3F` in the sketch.

### Plain LCD (16 pins, counted from the left with the pins on top)
| LCD pin | Goes to |
|---|---|
| 1 VSS | GND rail |
| 2 VDD | 5V rail |
| 3 V0 | middle leg of the 10 kOhm potentiometer (outer legs to 5V and GND) |
| 4 RS | pin 12 |
| 5 RW | GND rail |
| 6 E | pin 11 |
| 7 to 10 | nothing |
| 11 D4 | pin 5 |
| 12 D5 | pin 4 |
| 13 D6 | pin 3 |
| 14 D7 | pin 2 |
| 15 A (backlight +) | 5V rail through a 220 Ohm resistor |
| 16 K (backlight -) | GND rail |

Turn the potentiometer until the letters appear.

### Optional extras
| Part | Wiring |
|---|---|
| Green LED (room OK) | A0 to 220 Ohm resistor to long leg; short leg to GND |
| Red LED (room full) | A1 to 220 Ohm resistor to long leg; short leg to GND |
| Buzzer (active, 5 V) | + to A2, - to GND |
| Push button (one-sensor mode) | one leg to pin 8, the other to GND (no resistor) |

## Placing the sensors

Fix both sensors at about waist height (90 to 100 cm) on one side of the doorway, pointing straight across it,
about 10 to 15 cm apart: sensor A on the corridor side, sensor B on the room side. Keep the doorway empty
for the 2 seconds after power-on while it calibrates (the LCD says so), or press Measure the door again in the app.

## Uploading

1. Arduino IDE: Tools > Board > Arduino AVR Boards > Arduino Uno, and Tools > Port > the `usbserial` or `usbmodem` port.
2. For the I2C LCD only: Tools > Manage Libraries, install "LiquidCrystal I2C" by Frank de Brabander.
3. Set `LCD_I2C` and `TWO_SENSORS`, then press Upload.
4. Open Tools > Serial Monitor at 115200 baud: a line like `{"scout":1,"id":"SCOUT-UNO","ev":"hb",...}` arrives every second.
   Close the Serial Monitor before connecting the app, because only one program can use the port.

## What the LCD shows

```
WayFarer SCOUT
People: 12
```
The second line is the number of people in the room. `FULL` stands at its end when the room reaches its safe number (the
app sends it with "Send capacity to the device"), and the buzzer beeps three times. With one sensor, `OUT` stands there
while the button is set to count people out.
