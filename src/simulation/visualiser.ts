import type { Gfx } from '../components/PlanCanvas';
import { COLOURS, label } from '../draw/render';
import type { TraceFrame } from '../engine/agents';
import { flameRadius, heatNow, heatRadius, type FireHazard } from '../engine/fire';
import type { Grid } from '../engine/grid';
import { CSM, FIRE } from '../constants';
import { KINDS } from '../engine/sampling';

const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** A recorded frame as it is drawn: `held` says how far each person's colour has gone from walking (0) to held up (1). */
export interface ShownFrame extends TraceFrame { held: Float32Array }

const HELD = { windowFrames: 6, on: 0.7, off: 0.2, fadeFrames: 4 }; // frames are 0.5 s apart
const heldCache = new WeakMap<readonly TraceFrame[], Uint8Array[]>();

/**
 * Who is shown as held up, frame by frame, in quarters of the fade. People in a queue move in small stops and starts, so
 * the recorded state flips many times a minute and a dot coloured by it blinks. Here a person counts as held up once
 * they were slow for most of the last 3 s, and as walking again once they were hardly slow in them; the change then
 * fades over 2 s. Only the picture uses this: times and waiting are measured from the recorded state.
 */
function heldFrames(trace: readonly TraceFrame[]): Uint8Array[] {
  const known = heldCache.get(trace);
  if (known?.length === trace.length) return known;
  const n = trace[0]?.status.length ?? 0;
  const out = trace.map(() => new Uint8Array(n));
  for (let i = 0; i < n; i++) {
    let held = false;
    const states: number[] = [];
    for (let k = 0; k < trace.length; k++) {
      let slow = 0, moving = 0;
      for (let j = Math.max(0, k - HELD.windowFrames); j <= k; j++) {
        const s = trace[j]!.status[i];
        if (s === 1 || s === 2) moving++;
        if (s === 2) slow++;
      }
      const share = moving ? slow / moving : 0;
      held = held ? share > HELD.off : share >= HELD.on;
      states.push(held ? 1 : 0);
      let sum = 0;
      for (let j = Math.max(0, k - HELD.fadeFrames + 1); j <= k; j++) sum += states[j]!;
      out[k]![i] = sum;
    }
  }
  heldCache.set(trace, out);
  return out;
}

const SHADES = 16;
const ramps = new Map<string, string[]>();

/** The colour of somebody `held` of the way from `walking` to `waiting` (both #rrggbb). */
export function heldColour(held: number, walking: string, waiting: string): string {
  const key = walking + waiting;
  let ramp = ramps.get(key);
  if (!ramp) {
    const a = hexRgb(walking), b = hexRgb(waiting);
    ramp = Array.from({ length: SHADES + 1 }, (_, k) => `rgb(${a.map((v, c) => Math.round(v + ((b[c]! - v) * k) / SHADES)).join(', ')})`);
    ramps.set(key, ramp);
  }
  return ramp[Math.round(Math.min(1, Math.max(0, held)) * SHADES)]!;
}

/** The state of a trial at any moment: positions on a smooth curve through the recorded frames. */
export function frameAt(trace: readonly TraceFrame[] | null | undefined, t: number): ShownFrame | undefined {
  if (!trace || trace.length === 0) return undefined;
  let lo = 0;
  let hi = trace.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (trace[mid]!.t <= t) lo = mid; else hi = mid - 1; }
  const a = trace[lo]!;
  const b = trace[lo + 1];
  const shades = heldFrames(trace);
  const w = b && t > a.t ? Math.min(1, (t - a.t) / Math.max(1e-6, b.t - a.t)) : 0;
  const from = shades[lo]!, to = shades[b ? lo + 1 : lo]!;
  const held = Float32Array.from(from, (v, i) => (v + (to[i]! - v) * w) / HELD.fadeFrames);
  if (!b) return { ...a, held };
  const pos = new Float32Array(a.pos.length);
  // a smooth curve through the recorded half-seconds (a quadratic B-spline), so nobody turns with a jerk at each of them;
  // it runs within a few centimetres of what was recorded
  const k = w < 0.5 ? lo : lo + 1;
  const u = w < 0.5 ? w + 0.5 : w - 0.5;
  const mid = trace[k]!, before = trace[k - 1] ?? mid, after = trace[k + 1] ?? mid;
  const even = mid.t - before.t === after.t - mid.t;
  for (let i = 0; i < pos.length; i++) {
    const p = before.pos[i]!, q = mid.pos[i]!, r = after.pos[i]!;
    pos[i] = even ? 0.5 * ((1 - u) * (1 - u) * p + (1 + 2 * u - 2 * u * u) * q + u * u * r) : a.pos[i]! + (b.pos[i]! - a.pos[i]!) * w;
  }
  return { t, pos, status: a.status, held };
}

/** The slowest of 1x, 2x, 4x... at which a trial of `lastS` seconds plays in about a quarter of a minute. */
export function playbackSpeed(lastS: number): number {
  let x = 1;
  while (lastS / x > 15 && x < 64) x *= 2;
  return x;
}

let layerCanvas: HTMLCanvasElement | null = null;

/** The fire at time t: smoke (faint under the ceiling, dark once it is down to head height), flames, and the heat nobody walks through. */
export function drawFire(g: Gfx, grid: Grid | null, fires: FireHazard[], t: number): void {
  if (!grid || typeof document === 'undefined') return;
  const lit = fires.filter((f) => t >= f.activeAt);
  if (lit.length === 0) return;
  const { rows, cols } = grid;
  if (!layerCanvas) layerCanvas = document.createElement('canvas');
  if (layerCanvas.width !== cols || layerCanvas.height !== rows) { layerCanvas.width = cols; layerCanvas.height = rows; }
  const lc = layerCanvas.getContext('2d');
  if (!lc) return;
  const img = lc.createImageData(cols, rows);
  const [sr, sg, sb] = hexRgb(COLOURS.ink);
  for (let i = 0; i < rows * cols; i++) {
    let alpha = 0;
    for (const f of lit) {
      if (f.ceilingAt[i]! > t) continue;
      const L = f.layers[f.spaceOf[i]!];
      const k = Math.min(FIRE.maxSmokeTimeS, Math.floor(t - f.activeAt));
      const down = L ? 1 - L.heightM[k]! / Math.max(0.1, L.heightM[0]!) : 0;
      alpha = Math.max(alpha, f.smokeAt[i]! <= t ? 120 + 60 * down : 14 + 70 * down);
    }
    if (alpha <= 0) continue;
    const row = (i / cols) | 0;
    const o = 4 * ((rows - 1 - row) * cols + (i - row * cols));
    img.data[o] = sr; img.data[o + 1] = sg; img.data[o + 2] = sb; img.data[o + 3] = Math.round(alpha);
  }
  lc.putImageData(img, 0, 0);
  const a = g.w2s({ x: grid.originX, y: grid.originY + rows * grid.metresPerCell });
  const b = g.w2s({ x: grid.originX + cols * grid.metresPerCell, y: grid.originY });
  const { ctx } = g;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(layerCanvas, a.x, a.y, b.x - a.x, b.y - a.y);
  for (const f of lit) {
    const c = g.w2s({ x: f.x, y: f.y });
    const q = heatNow(f, t);
    ctx.strokeStyle = COLOURS.vermillion;
    ctx.globalAlpha = 0.7;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, Math.max(9, heatRadius(q) * g.scale), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = COLOURS.vermillion;
    ctx.beginPath();
    ctx.arc(c.x, c.y, Math.max(5, flameRadius(q) * g.scale), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Under this a dot could not be seen: in a large building seen whole, people are drawn larger than they are. */
const SMALLEST_BODY_PX = 1.5;
const BODY_M = KINDS.map((k) => CSM.radius[k]);

/**
 * Half the width of a person on the screen, in pixels: the body the simulation moves (an adult is 0.4 m wide), at the
 * scale of the plan, so that a person beside a 1 m door looks as they would there.
 */
export function bodyRadius(scale: number, kind = 0): number {
  return Math.max(SMALLEST_BODY_PX, (BODY_M[kind] ?? BODY_M[0]!) * scale);
}

/** One person from above. Once they are large enough to touch, a pale edge keeps two people in a crowd apart. */
export function drawBody(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, edge: string = COLOURS.paper): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  if (r < 4) return;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Everybody in one frame, seen from above: those held up in brass, casualties as vermillion crosses. `kinds` gives each their size. */
export function drawPeople(g: Gfx, frame: ShownFrame, kinds?: Uint8Array): void {
  const { ctx } = g;
  for (let i = 0; i < frame.status.length; i++) {
    const st = frame.status[i]!;
    if (st === 3) continue; // out
    const s = g.w2s({ x: frame.pos[2 * i]!, y: frame.pos[2 * i + 1]! });
    const r = bodyRadius(g.scale, kinds?.[i]);
    if (st === 4) {
      ctx.strokeStyle = COLOURS.vermillion;
      ctx.lineWidth = Math.max(1.5, r / 4);
      ctx.beginPath();
      ctx.moveTo(s.x - r, s.y - r);
      ctx.lineTo(s.x + r, s.y + r);
      ctx.moveTo(s.x + r, s.y - r);
      ctx.lineTo(s.x - r, s.y + r);
      ctx.stroke();
      continue;
    }
    drawBody(ctx, s.x, s.y, r, st === 0 ? COLOURS.inkFaint : st === 5 ? COLOURS.inkSoft : heldColour(frame.held[i]!, COLOURS.ink, COLOURS.brass));
  }
}

/** One animation frame of the preview run, with its time. */
export function drawTraceFrame(g: Gfx, frame: ShownFrame | undefined, kinds?: Uint8Array, clock = true): void {
  if (!frame) return;
  drawPeople(g, frame, kinds);
  if (clock) label(g, `${Math.round(frame.t)} s`, g.s2w(56, 18), { colour: COLOURS.ink, size: 12 });
}

export function countOut(frame: TraceFrame | undefined): { out: number; dead: number; total: number } {
  if (!frame) return { out: 0, dead: 0, total: 0 };
  let out = 0;
  let dead = 0;
  for (const s of frame.status) {
    if (s === 3) out++;
    else if (s === 4) dead++;
  }
  return { out, dead, total: frame.status.length };
}
