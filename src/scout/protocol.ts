/**
 * WayFarer S.C.O.U.T. (Sensor for Counting Occupants Using Transit) — the line protocol.
 *
 * The device, an Arduino Uno (firmware/scout-uno/scout-uno.ino), writes one JSON object per line on the USB serial port
 * at 115200 baud. Every field is short, because the Uno has little memory:
 *
 *   {"scout":1,"id":"SCOUT-1","ev":"in","seq":12,"ms":53120,"occ":7,"in":10,"out":3,"cap":30,"dA":182,"dB":179}
 *
 *   scout  protocol version (1)
 *   id     the device's name
 *   ev     what happened: "in" | "out" (a person crossed), "hb" (heartbeat, once a second), "hello" (just started),
 *          "reset" (counts cleared), "cal" (sensors re-measured the empty doorway), "cap" (capacity changed), "err"
 *   seq    event number since power-on (heartbeats repeat the last one), so the app can see a lost line
 *   ms     device clock, milliseconds since power-on
 *   occ    people inside now (never below 0); in/out: totals since the last reset; cap: capacity set on the device
 *   dA dB  the last distance each sensor measured, in cm (heartbeats only; 0 = no echo)
 *   bA bB  the empty-doorway distance each sensor learnt at calibration, in cm
 *
 * Anything that is not such a line (noise while the board starts, debug text) is ignored, never an error.
 */

export type ScoutEventKind = 'in' | 'out' | 'hb' | 'hello' | 'reset' | 'cal' | 'cap' | 'err'
  /** the typed-in link only: the count was set to a number somebody read off the device */
  | 'set';

export interface ScoutMessage {
  id: string;
  ev: ScoutEventKind;
  seq: number;
  ms: number;
  occ: number;
  in: number;
  out: number;
  cap: number | null;
  dA: number | null;
  dB: number | null;
  bA: number | null;
  bB: number | null;
  msg?: string;
}

const KINDS: ReadonlySet<string> = new Set(['in', 'out', 'hb', 'hello', 'reset', 'cal', 'cap', 'err']);

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = (v: unknown): number => {
  const n = num(v);
  return n === null ? 0 : Math.max(0, Math.round(n));
};

/** One line from the device, or null when the line is not a S.C.O.U.T. message. Never throws. */
export function parseScoutLine(line: string): ScoutMessage | null {
  const s = line.trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let o: Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(s.slice(a, b + 1));
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    o = v as Record<string, unknown>;
  } catch {
    return null;
  }
  if (o.scout !== 1 || typeof o.ev !== 'string' || !KINDS.has(o.ev)) return null;
  return {
    id: typeof o.id === 'string' && o.id ? o.id.slice(0, 32) : 'SCOUT',
    ev: o.ev as ScoutEventKind,
    seq: count(o.seq),
    ms: count(o.ms),
    occ: count(o.occ),
    in: count(o.in),
    out: count(o.out),
    cap: num(o.cap) !== null && (o.cap as number) > 0 ? Math.round(o.cap as number) : null,
    dA: num(o.dA),
    dB: num(o.dB),
    bA: num(o.bA),
    bB: num(o.bB),
    msg: typeof o.msg === 'string' ? o.msg.slice(0, 200) : undefined,
  };
}

/**
 * Splits a stream of text into lines. Serial data arrives in arbitrary pieces: a line can be cut in two, or several can
 * arrive together. Feed each piece in; complete lines come out, the unfinished tail waits for the next piece.
 */
export class LineSplitter {
  private buf = '';
  push(chunk: string): string[] {
    this.buf += chunk;
    const parts = this.buf.split(/\r?\n/);
    this.buf = parts.pop() ?? '';
    if (this.buf.length > 4096) this.buf = ''; // a device that never sends a newline is not a S.C.O.U.T.
    return parts.filter((p) => p.trim().length > 0);
  }
}

/** Commands the app may send to the device (one per line). The firmware ignores anything else. */
export const SCOUT_COMMANDS = {
  reset: 'reset',
  calibrate: 'cal',
  capacity: (n: number) => `cap ${Math.max(1, Math.round(n))}`,
  simulateIn: 'sim in',
  simulateOut: 'sim out',
  /** typed-in link only: set the count to the number on the device's screen (the firmware ignores it) */
  setCount: (n: number) => `set ${Math.max(0, Math.round(n))}`,
} as const;
