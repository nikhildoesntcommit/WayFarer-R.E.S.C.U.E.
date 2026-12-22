import { useState, type MouseEvent } from 'react';
import sketchFile from '../../firmware/scout-uno/scout-uno.ino?raw';
import { downloadText } from '../utils/download';

type Lcd = 'plain' | 'i2c';
interface Row { pin: string; to: string; via?: '10 kΩ' | '220 Ω' }

/** What each LCD is wired to, pin by pin. '5V' and 'GND' are the breadboard's rails. */
const LCD_ROWS: Record<Lcd, Row[]> = {
  plain: [
    { pin: '1 VSS', to: 'GND' }, { pin: '2 VDD', to: '5V' }, { pin: '3 V0', to: 'pot', via: '10 kΩ' }, { pin: '4 RS', to: '12' }, { pin: '5 RW', to: 'GND' }, { pin: '6 E', to: '11' },
    { pin: '11 D4', to: '5' }, { pin: '12 D5', to: '4' }, { pin: '13 D6', to: '3' }, { pin: '14 D7', to: '2' }, { pin: '15 A', to: '5V', via: '220 Ω' }, { pin: '16 K', to: 'GND' },
  ],
  i2c: [{ pin: 'GND', to: 'GND' }, { pin: 'VCC', to: '5V' }, { pin: 'SDA', to: 'A4' }, { pin: 'SCL', to: 'A5' }],
};
const SENSOR_ROWS: Row[] = [{ pin: 'VCC', to: '5V' }, { pin: 'TRIG', to: '9' }, { pin: 'ECHO', to: '10' }, { pin: 'GND', to: 'GND' }];
const BUTTON_ROWS: Row[] = [{ pin: 'Leg 1', to: '8' }, { pin: 'Leg 2', to: 'GND' }];

const where = (r: Row): string => (r.to === 'pot' ? 'Middle leg of the potentiometer (outer legs: 5V and GND)' : r.to === '5V' ? `5V${r.via ? ` through ${r.via}` : ''}` : r.to === 'GND' ? 'GND' : `Pin ${r.to}`);
const sketchFor = (lcd: Lcd): string => sketchFile.replace(/^#define LCD_I2C\s+\d/m, `#define LCD_I2C      ${lcd === 'i2c' ? 1 : 0}`);

/** The wiring as a drawing: the LCD on the left, the Uno in the middle, sensor and button on the right, and the two rails between them. */
function WiringMap({ lcd }: { lcd: Lcd }) {
  const STEP = 27, TOP = 62;
  const rows = LCD_ROWS[lcd];
  const y = (k: number) => TOP + k * STEP;
  const power = Math.max(rows.length, 8); // the Uno's own 5V and GND come below its signal pins
  const y5 = y(power), yG = y(power + 1);
  const bottom = yG + 28;
  const H = bottom + 34;
  const rail = { gnd: 318, v5: 350, gndR: 640, v5R: 672 };
  const uno = { x: 420, w: 150 };
  const right = { x: 750, w: 110 };
  const ySensor = (k: number) => y(k), yButton = (k: number) => y(k + 6);
  const joint = (x: number, yy: number, kind: 'v5' | 'gnd') => <circle key={`${x}-${yy}`} cx={x} cy={yy} r={4} className={`wire-dot ${kind}`} />;
  const pin = (x: number, yy: number) => <rect x={x - 4} y={yy - 4} width={8} height={8} className="wire-pin" />;
  const rightWire = (r: Row, yy: number) => (
    <g key={r.pin}>
      {r.to === '5V' ? <><path d={`M${right.x} ${yy}H${rail.v5R}`} className="wire v5" />{joint(rail.v5R, yy, 'v5')}</>
        : r.to === 'GND' ? <><path d={`M${right.x} ${yy}H${rail.gndR}`} className="wire gnd" />{joint(rail.gndR, yy, 'gnd')}</>
          : <><path d={`M${right.x} ${yy}H${uno.x + uno.w}`} className="wire signal" />{pin(uno.x + uno.w, yy)}<text x={uno.x + uno.w - 10} y={yy + 4} textAnchor="end">{r.to}</text></>}
      {pin(right.x, yy)}<text x={right.x + 12} y={yy + 4}>{r.pin}</text>
    </g>
  );
  return (
    <svg viewBox={`0 0 880 ${H}`} className="scout-wiring" role="img" aria-label="Wiring of the LCD, the ultrasonic sensor and the button to the Arduino Uno. The list below has the same connections.">
      {/* the rails, along the bottom to the other side */}
      <path d={`M${rail.gnd} ${TOP - 18}V${bottom}H${rail.gndR}V${TOP - 18}`} className="wire rail gnd" />
      <path d={`M${rail.v5} ${TOP - 18}V${bottom + 14}H${rail.v5R}V${TOP - 18}`} className="wire rail v5" />
      <text x={rail.gnd} y={TOP - 26} textAnchor="middle" className="strong">GND</text><text x={rail.v5} y={TOP - 26} textAnchor="middle" className="strong">5V</text>
      <text x={rail.gndR} y={TOP - 26} textAnchor="middle" className="strong">GND</text><text x={rail.v5R} y={TOP - 26} textAnchor="middle" className="strong">5V</text>

      {/* the parts */}
      <rect x={20} y={TOP - 22} width={140} height={(rows.length - 1) * STEP + 44} rx={8} className="part lcd" />
      <text x={20} y={TOP - 32} className="strong">{lcd === 'plain' ? 'LCD, 16 pins' : 'LCD, 4-pin board'}</text>
      <rect x={uno.x} y={TOP - 22} width={uno.w} height={yG - TOP + 44} rx={8} className="part uno" />
      <text x={uno.x + uno.w / 2} y={TOP - 32} textAnchor="middle" className="strong">Arduino Uno</text>
      <rect x={uno.x + uno.w / 2 - 30} y={yG - 6} width={60} height={22} rx={3} className="part usb" /><text x={uno.x + uno.w / 2} y={yG + 9} textAnchor="middle">USB</text>
      <rect x={right.x} y={TOP - 22} width={right.w} height={3 * STEP + 44} rx={8} className="part" />
      <text x={right.x + right.w} y={TOP - 32} textAnchor="end" className="strong">HC-SR04 sensor</text>
      <rect x={right.x} y={yButton(0) - 20} width={right.w} height={STEP + 40} rx={8} className="part" />
      <text x={right.x + right.w} y={yButton(0) - 28} textAnchor="end" className="strong">Push button</text>

      {/* the LCD's wires */}
      {rows.map((r, k) => {
        const yy = y(k);
        const signal = r.to !== '5V' && r.to !== 'GND' && r.to !== 'pot';
        return (
          <g key={r.pin}>
            {r.to === 'pot' ? (
              <>
                <path d={`M160 ${yy}H200`} className="wire signal" />
                <path d={`M276 ${yy - 5}H${rail.gnd}`} className="wire gnd" />{joint(rail.gnd, yy - 5, 'gnd')}
                <path d={`M276 ${yy + 6}H${rail.v5}`} className="wire v5" />{joint(rail.v5, yy + 6, 'v5')}
              </>
            ) : signal ? <path d={`M160 ${yy}H${uno.x}`} className="wire signal" />
              : <><path d={`M160 ${yy}H${r.to === '5V' ? rail.v5 : rail.gnd}`} className={`wire ${r.to === '5V' ? 'v5' : 'gnd'}`} />{joint(r.to === '5V' ? rail.v5 : rail.gnd, yy, r.to === '5V' ? 'v5' : 'gnd')}</>}
            {r.via ? <><rect x={200} y={yy - 11} width={76} height={22} rx={r.to === 'pot' ? 11 : 3} className="part small" /><text x={238} y={yy + 4} textAnchor="middle">{r.via}</text></> : null}
            {pin(160, yy)}<text x={148} y={yy + 4} textAnchor="end">{r.pin}</text>
            {signal ? <>{pin(uno.x, yy)}<text x={uno.x + 10} y={yy + 4}>{r.to}</text></> : null}
          </g>
        );
      })}
      {/* the Uno feeds the rails */}
      <path d={`M${uno.x} ${y5}H${rail.v5}`} className="wire v5" />{joint(rail.v5, y5, 'v5')}{pin(uno.x, y5)}<text x={uno.x + 10} y={y5 + 4}>5V</text>
      <path d={`M${uno.x} ${yG}H${rail.gnd}`} className="wire gnd" />{joint(rail.gnd, yG, 'gnd')}{pin(uno.x, yG)}<text x={uno.x + 10} y={yG + 4}>GND</text>
      {SENSOR_ROWS.map((r, k) => rightWire(r, ySensor(k)))}
      {BUTTON_ROWS.map((r, k) => rightWire(r, yButton(k)))}
    </svg>
  );
}

function PinList({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <table>
      <thead><tr><th scope="col">{title}</th><th scope="col">Arduino Uno</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.pin}><th scope="row">{r.pin}</th><td>{where(r)}</td></tr>)}</tbody>
    </table>
  );
}

/** Open the guide from a link further up the page. */
export function openSetup(e: MouseEvent): void {
  e.preventDefault();
  const el = document.getElementById('scout-setup') as HTMLDetailsElement | null;
  if (!el) return;
  el.open = true;
  el.scrollIntoView({ block: 'start' });
}

/** Building the counter: parts, wiring, code, placing. The code is the file in firmware/scout-uno itself. */
export function ScoutSetup() {
  const [lcd, setLcd] = useState<Lcd>('plain');
  const [copied, setCopied] = useState(false);
  const code = sketchFor(lcd);
  const save = () => downloadText('scout-uno.ino', code, 'text/plain');
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { save(); }
  };
  return (
    <details className="panel scout-setup" id="scout-setup" data-testid="scout-setup">
      <summary>Set up S.C.O.U.T.: wiring and Arduino code</summary>

      <h4>Parts</h4>
      <div className="segmented" role="group" aria-label="Type of LCD">
        <button className={`btn small ${lcd === 'plain' ? 'primary' : ''}`} aria-pressed={lcd === 'plain'} onClick={() => setLcd('plain')}>LCD with 16 pins</button>
        <button className={`btn small ${lcd === 'i2c' ? 'primary' : ''}`} aria-pressed={lcd === 'i2c'} onClick={() => setLcd('i2c')}>LCD with a 4-pin board on the back</button>
      </div>
      <p>Arduino Uno with its USB cable, HC-SR04 ultrasonic sensor, 16×2 LCD, push button, breadboard and jumper wires{lcd === 'plain' ? ', 10 kΩ potentiometer, 220 Ω resistor' : ''}.</p>

      <h4>Wiring</h4>
      <p>Unplug the USB cable first. Use the two long rails of the breadboard for 5V and GND. A dot marks a connection; wires that cross without one do not touch.</p>
      <div className="scout-wiring-box" tabIndex={0} role="region" aria-label="Wiring drawing"><WiringMap lcd={lcd} /></div>
      <p className="small muted scout-swipe">Swipe the drawing sideways to see all of it.</p>
      {lcd === 'plain' ? <p className="small muted">The LCD’s pins are numbered from the left, with the row of pins at the top. Pins 7 to 10 stay empty. The part marked 10 kΩ is the potentiometer, which sets the contrast.</p> : null}
      <details><summary>The connections as a list</summary>
        <div className="scout-pins"><PinList title="LCD" rows={LCD_ROWS[lcd]} /><PinList title="HC-SR04 sensor" rows={SENSOR_ROWS} /><PinList title="Push button" rows={BUTTON_ROWS} /></div>
      </details>

      <h4>Code</h4>
      <ol>
        <li>Download the code and open it in the Arduino IDE, or paste it into a new sketch.</li>
        {lcd === 'i2c' ? <li>In Tools → Manage Libraries, install “LiquidCrystal I2C” by Frank de Brabander.</li> : null}
        <li>Plug in the USB cable. Under Tools, set Board to Arduino Uno and Port to the port of the Uno.</li>
        <li>Press Upload.</li>
      </ol>
      <div className="row-gap">
        <button className="btn primary" onClick={save} data-testid="scout-code-save">Download scout-uno.ino</button>
        <button className="btn" onClick={() => void copy()} data-testid="scout-code-copy">{copied ? 'Copied' : 'Copy the code'}</button>
      </div>
      <pre className="scout-code" tabIndex={0} aria-label="Arduino code" data-testid="scout-code"><code>{code}</code></pre>

      <h4>In the doorway</h4>
      <ol>
        <li>Fix the sensor to the door frame at waist height, 90 to 100 cm up, pointing straight across the opening.</li>
        <li>Keep the doorway clear for two seconds after the power comes on, while the sensor measures it.</li>
        <li>Press “Connect by USB cable” on this page and choose the port of the Uno. Close the Serial Monitor first, because only one program can use the port.</li>
      </ol>
      <pre className="scout-lcd" aria-label="What the LCD shows">{'WayFarer SCOUT  \nPeople: 12      '}</pre>
      <p>The second line is the number of people in the room. Each person who passes is counted in. Press the button to count people out: the LCD then shows OUT at the end of the line. Press it again to go back.</p>

      <h4>If something is wrong</h4>
      <ul>
        <li>{lcd === 'plain' ? 'The LCD is lit but empty, or shows only blocks: turn the potentiometer.' : 'The LCD is lit but empty: turn the small screw on its back. If that does not help, change 0x27 to 0x3F in the code.'}</li>
        <li>People are missed or counted twice: make sure that nothing else is in the sensor’s path, then press “Measure the door again”.</li>
        <li>The port is not in the list: try another USB cable. Some only carry power.</li>
      </ul>
    </details>
  );
}
