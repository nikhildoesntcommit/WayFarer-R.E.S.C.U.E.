import { LineSplitter, parseScoutLine, type ScoutMessage } from './protocol';

/**
 * Three ways to reach a S.C.O.U.T. device, which is an Arduino Uno. All of them hand the same messages to the page:
 *
 *  - USB cable (Web Serial): the laptop at the exhibition. Needs Chrome or Edge on a computer; works offline and on the
 *    https:// site, so it is the main way. Safari and Firefox do not have Web Serial.
 *  - Typed in: the device runs on a battery away from the laptop and shows its count on its own screen (the Uno's LCD);
 *    someone reads the number and types it into the page. Works in any browser, phones included.
 *  - Practice device: a stand-in in the page that behaves like the real one (people arrive and leave at random, and the
 *    + / − buttons or the I and O keys add a person). Used when there is no device, or when the real one fails.
 */

export type ScoutLinkKind = 'usb' | 'manual' | 'demo';

export interface ScoutLink {
  kind: ScoutLinkKind;
  /** send one command line to the device (ignored by links that cannot send) */
  send(cmd: string): Promise<void>;
  close(): Promise<void>;
}

export interface LinkCallbacks {
  onMessage: (m: ScoutMessage) => void;
  onClosed: (why: string) => void;
}

// ---- Web Serial (typed locally: the DOM library in this TypeScript does not describe it) ----
interface SerialPortLike {
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}
interface SerialLike {
  requestPort(o?: { filters?: { usbVendorId: number }[] }): Promise<SerialPortLike>;
}

export const hasWebSerial = (): boolean => typeof navigator !== 'undefined' && 'serial' in navigator;

/** Opens the port the user picks in the browser's own chooser and reads lines from it. */
export async function connectUsb(cb: LinkCallbacks, baudRate = 115200): Promise<ScoutLink> {
  if (!hasWebSerial()) throw new Error('This browser cannot use a USB serial device. Use Chrome or Edge on a laptop, or the practice device.');
  const serial = (navigator as unknown as { serial: SerialLike }).serial;
  const port = await serial.requestPort();
  await port.open({ baudRate });
  let open = true;
  const reader = port.readable!.getReader();
  const dec = new TextDecoder();
  const split = new LineSplitter();
  (async () => {
    let why = 'The USB device was unplugged.';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const line of split.push(dec.decode(value, { stream: true }))) {
          const m = parseScoutLine(line);
          if (m) cb.onMessage(m);
        }
      }
    } catch (e) {
      why = e instanceof Error ? e.message : String(e);
    } finally {
      try { reader.releaseLock(); } catch { /* already released */ }
      if (open) { open = false; cb.onClosed(why); }
    }
  })();
  const enc = new TextEncoder();
  return {
    kind: 'usb',
    async send(cmd) {
      if (!port.writable) return;
      const w = port.writable.getWriter();
      try { await w.write(enc.encode(cmd.trim() + '\n')); } finally { w.releaseLock(); }
    },
    async close() {
      if (!open) return;
      open = false;
      try { await reader.cancel(); } catch { /* closing anyway */ }
      try { await port.close(); } catch { /* closing anyway */ }
    },
  };
}

/**
 * The practice device. People arrive at random (a Poisson stream) until the room is about `fill` full, then drift in and
 * out; `send('sim in')` / `send('sim out')` add or remove one person, exactly as the real firmware does.
 */
export function connectDemo(cb: LinkCallbacks, opts: { cap?: number; fill?: number; auto?: boolean } = {}): ScoutLink & { setAuto(on: boolean): void } {
  const cap = opts.cap ?? 30;
  const fill = opts.fill ?? 0.6;
  let auto = opts.auto ?? true;
  let occ = 0, nin = 0, nout = 0, seq = 0;
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const msg = (ev: ScoutMessage['ev']): ScoutMessage => ({ id: 'PRACTICE', ev, seq, ms: ms(), occ, in: nin, out: nout, cap, dA: 180, dB: 180, bA: 180, bB: 180 });
  const step = (dir: 'in' | 'out') => {
    if (dir === 'out' && occ === 0) return;
    seq++;
    if (dir === 'in') { occ++; nin++; } else { occ--; nout++; }
    cb.onMessage(msg(dir));
  };
  window.setTimeout(() => cb.onMessage(msg('hello')), 0);
  const hb = window.setInterval(() => cb.onMessage(msg('hb')), 1000);
  const tick = window.setInterval(() => {
    if (!auto) return;
    const want = cap * fill;
    const pIn = occ < want ? 0.45 : 0.12;
    const pOut = occ < want ? 0.05 : 0.12;
    const r = Math.random();
    if (r < pIn) step('in'); else if (r < pIn + pOut) step('out');
  }, 700);
  return {
    kind: 'demo',
    setAuto(on) { auto = on; },
    async send(cmd) {
      const c = cmd.trim();
      if (c === 'sim in') step('in');
      else if (c === 'sim out') step('out');
      else if (c === 'reset') { occ = 0; nin = 0; nout = 0; seq++; cb.onMessage(msg('reset')); }
    },
    async close() { window.clearInterval(hb); window.clearInterval(tick); },
  };
}

/** The most a typed-in count can be, so a slip of the finger cannot ask for thousands of people. */
export const MANUAL_MAX = 999;

/**
 * The typed-in link. The count comes from a person reading the device's screen, so there is no device to talk to:
 * `send('set N')` sets the count to N as one entry, not as N people walking in within the same second, and `send('sim in')` / `send('sim out')` / `send('reset')` work as they do on the real firmware.
 */
export function connectManual(cb: LinkCallbacks, startOcc = 0): ScoutLink {
  let occ = 0, nin = 0, nout = 0, seq = 0;
  const t0 = performance.now();
  const msg = (ev: ScoutMessage['ev']): ScoutMessage => ({
    id: 'LCD', ev, seq, ms: Math.round(performance.now() - t0), occ, in: nin, out: nout, cap: null, dA: null, dB: null, bA: null, bB: null,
  });
  const step = (dir: 'in' | 'out') => {
    if (dir === 'out' && occ === 0) return;
    if (dir === 'in' && occ >= MANUAL_MAX) return;
    seq++;
    if (dir === 'in') { occ++; nin++; } else { occ--; nout++; }
    cb.onMessage(msg(dir));
  };
  const setTo = (n: number) => {
    const want = Math.max(0, Math.min(MANUAL_MAX, Math.round(n)));
    if (want === occ) return;
    occ = want;
    seq++;
    cb.onMessage(msg('set'));
  };
  setTimeout(() => { cb.onMessage(msg('hello')); setTo(startOcc); }, 0);
  // the page shows "No signal" when nothing arrives for a few seconds; a typed count is always current
  const hb = setInterval(() => cb.onMessage(msg('hb')), 1000);
  return {
    kind: 'manual',
    async send(cmd) {
      const c = cmd.trim();
      const m = /^set (\d+)$/.exec(c);
      if (m) setTo(Number(m[1]));
      else if (c === 'sim in') step('in');
      else if (c === 'sim out') step('out');
      else if (c === 'reset') { occ = 0; nin = 0; nout = 0; seq++; cb.onMessage(msg('reset')); }
    },
    async close() { clearInterval(hb); },
  };
}
