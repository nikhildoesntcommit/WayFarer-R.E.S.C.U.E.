/**
 * A stand-in for a depth camera (V4): given a room that is known exactly, it produces the measurements a phone carried
 * round that room would produce, with the kind of error a phone depth sensor has. It serves two purposes:
 *   - tests: the reconstruction is checked against rooms whose true shape is known;
 *   - "Practice scan" in the app: the whole scan screen can be tried on a laptop, clearly labelled as simulated.
 * It is NOT evidence about any real phone: the noise model (error growing with the square of the distance) is a
 * textbook assumption, not a measurement of a device.
 */
import type { WorldPoint, WorldPolygon } from '../../types';
import { pointInPolygon } from '../../utils/geo';
import { SeededRandom } from '../../utils/seeds';
import { Ingest } from './evidence';

export interface SimRoom {
  /** outline, counter-clockwise, metres */
  polygon: WorldPolygon;
  /** height of the walls, and of the flat ceiling over the room */
  wallHeightM: number;
  /** door openings: edge index and the interval along it (m from the edge's first corner); 2.05 m high */
  doors: { edge: number; from: number; to: number }[];
  /** furniture: axis-aligned boxes standing on the floor */
  boxes: { x0: number; y0: number; x1: number; y1: number; h: number }[];
}

export interface SimOptions {
  seed?: number;
  /** depth error: sigma = noise * distance² (m). 0.004 gives about 4 cm at 3 m. */
  noise?: number;
  /** how far from the walls the person walks (m) */
  inset?: number;
  /** leave the last part of the loop unwalked (0..1), to test an unfinished scan */
  stopAt?: number;
  raysPerFrame?: number;
}

const DOOR_H = 2.05;

/** Distance along a ray (origin o, unit direction d, in 3-D with z up) to the first surface of the room, or Infinity. */
function cast(room: SimRoom, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  let best = Infinity;
  const horiz = Math.hypot(dx, dy);
  // walls
  if (horiz > 1e-9) {
    const P = room.polygon;
    for (let e = 0; e < P.length; e++) {
      const a = P[e]!, b = P[(e + 1) % P.length]!;
      const ex = b.x - a.x, ey = b.y - a.y;
      const det = dx * -ey + ex * dy; // solve o + t d = a + s e  (in plan)
      if (Math.abs(det) < 1e-12) continue;
      const rx = a.x - ox, ry = a.y - oy;
      const t = (rx * -ey + ex * ry) / det;
      const s = (dx * ry - dy * rx) / det;
      if (t <= 1e-6 || s < 0 || s > 1 || t >= best) continue;
      const z = oz + dz * t;
      if (z < 0 || z > room.wallHeightM) continue;
      const along = s * Math.hypot(ex, ey);
      if (z < DOOR_H && room.doors.some((d) => d.edge === e && along > d.from && along < d.to)) continue; // through the doorway
      best = t;
    }
  }
  // floor (it carries on beyond the doorways)
  if (dz < -1e-9) { const t = -oz / dz; if (t > 1e-6 && t < best) best = t; }
  // ceiling, over the room only (beyond a doorway the ray carries on)
  if (dz > 1e-9) {
    const t = (room.wallHeightM - oz) / dz;
    if (t > 1e-6 && t < best && pointInPolygon({ x: ox + dx * t, y: oy + dy * t }, room.polygon)) best = t;
  }
  // furniture (slab test)
  for (const b of room.boxes) {
    let t0 = 0, t1 = best;
    const slab = (o: number, d: number, lo: number, hi: number): boolean => {
      if (Math.abs(d) < 1e-12) return o >= lo && o <= hi;
      let a = (lo - o) / d, c = (hi - o) / d;
      if (a > c) [a, c] = [c, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, c);
      return t0 <= t1;
    };
    if (slab(ox, dx, b.x0, b.x1) && slab(oy, dy, b.y0, b.y1) && slab(oz, dz, 0, b.h) && t0 > 1e-6 && t0 < best) best = t0;
  }
  return best;
}

/** The loop a person walks: the outline pulled in by `inset` (corner by corner, towards the middle). */
export function walkLoop(polygon: WorldPolygon, inset: number): WorldPoint[] {
  const n = polygon.length;
  return polygon.map((p, i) => {
    const a = polygon[(i + n - 1) % n]!, b = polygon[(i + 1) % n]!;
    const e1x = p.x - a.x, e1y = p.y - a.y, e2x = b.x - p.x, e2y = b.y - p.y;
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1;
    // inward normals of the two edges (counter-clockwise outline: inside is to the left)
    const n1x = -e1y / l1, n1y = e1x / l1, n2x = -e2y / l2, n2y = e2x / l2;
    const bx = n1x + n2x, by = n1y + n2y;
    const k = inset / Math.max(0.3, (bx * n1x + by * n1y));
    return { x: p.x + bx * k, y: p.y + by * k };
  });
}

const H = 1.4;

/** Is (x, y) inside the room and at least `clear` from its walls? */
function inside(room: SimRoom, x: number, y: number, clear: number): boolean {
  if (!pointInPolygon({ x, y }, room.polygon)) return false;
  const P = room.polygon;
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!, b = P[(i + 1) % P.length]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - a.x - t * dx, y - a.y - t * dy) < clear) return false;
  }
  return true;
}

/** One frame of the simulated phone at (px, py), camera turned to `head`: a fan of depth rays, with noise. */
function shoot(room: SimRoom, ingest: Pick<Ingest, 'pose' | 'point'>, rng: SeededRandom, noise: number, rays: number, px: number, py: number, head: number): void {
  ingest.pose(px, -py);
  for (let r = 0; r < rays; r++) {
    const az = head + (rng.next() - 0.5) * 1.05; // about a 60 degree field of view
    const el = -0.75 + rng.next() * 1.25; // from well below the horizon to above it
    const c = Math.cos(el);
    const dx = Math.cos(az) * c, dy = Math.sin(az) * c, dz = Math.sin(el);
    const t = cast(room, px, py, H, dx, dy, dz);
    if (!Number.isFinite(t) || t > 6.5) continue;
    const tn = t + rng.normal() * noise * t * t;
    // plan (x, y) with z up  ->  device frame (x, y up, z = -plan y)
    ingest.point(px, H, -py, px + dx * tn, H + dz * tn, -(py + dy * tn));
  }
}

/**
 * Someone doing what the guidance says: from `from`, walk towards `at` until about 1.5 m from it, camera on it and
 * sweeping a little, then stand and look for a moment. Returns where they end up.
 */
export function simulateLook(room: SimRoom, ingest: Pick<Ingest, 'pose' | 'point'>, from: WorldPoint, at: WorldPoint, opts: { seed?: number; noise?: number; frames?: number } = {}): WorldPoint {
  const rng = new SeededRandom(opts.seed ?? 7);
  const frames = opts.frames ?? 30;
  // where to look from: about 1.8 m in front of the spot, towards the middle of the room (a person steps back from
  // a wall to look at it, rather than sidle along it); failing that, 1.5 m short of it on the way there
  const cx = room.polygon.reduce((s, p) => s + p.x, 0) / room.polygon.length, cy = room.polygon.reduce((s, p) => s + p.y, 0) / room.polygon.length;
  const cl = Math.hypot(cx - at.x, cy - at.y) || 1;
  let to = { x: at.x + ((cx - at.x) / cl) * 1.8, y: at.y + ((cy - at.y) / cl) * 1.8 };
  if (!inside(room, to.x, to.y, 0.3)) {
    const d0 = Math.hypot(at.x - from.x, at.y - from.y) || 1, go0 = Math.max(0, d0 - 1.5);
    to = { x: from.x + ((at.x - from.x) / d0) * go0, y: from.y + ((at.y - from.y) / d0) * go0 };
  }
  let px = from.x, py = from.y;
  for (let k = 0; k < frames; k++) {
    const u = Math.min(1, k / (frames * 0.6));
    const nx = from.x + (to.x - from.x) * u, ny = from.y + (to.y - from.y) * u;
    // nobody walks through a wall: they stop short of it (30 cm in)
    if (inside(room, nx, ny, 0.3)) { px = nx; py = ny; }
    const head = Math.atan2(at.y - py, at.x - px) + Math.sin(k * 0.5) * 0.35;
    shoot(room, ingest, rng, opts.noise ?? 0.004, 90, px, py, head);
  }
  return { x: px, y: py };
}

/**
 * Someone walking along a wall from end to end, `away` metres in from it on the room's side (to the left of a -> b,
 * as outlines run anticlockwise), camera on the wall and swinging a little. Returns where they end up.
 */
export function simulateAlong(room: SimRoom, ingest: Pick<Ingest, 'pose' | 'point'>, a: WorldPoint, b: WorldPoint, opts: { seed?: number; noise?: number; away?: number } = {}): WorldPoint {
  const rng = new SeededRandom(opts.seed ?? 7);
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const away = opts.away ?? 1.8;
  const inx = -uy, iny = ux; // into the room
  const frames = Math.max(12, Math.round(len / 0.12));
  let px = a.x, py = a.y;
  for (let k = 0; k <= frames; k++) {
    const t = 0.3 + ((len - 0.6) * k) / frames;
    const nx = a.x + ux * t + inx * away, ny = a.y + uy * t + iny * away;
    // nobody walks through a wall: where the line they are told to walk is outside the room, they stay put
    if (!inside(room, nx, ny, 0.3)) continue;
    px = nx; py = ny;
    const head = Math.atan2(-iny, -inx) + Math.sin(k * 0.4) * 0.5;
    shoot(room, ingest, rng, opts.noise ?? 0.004, 90, px, py, head);
  }
  return { x: px, y: py };
}

/**
 * Someone who stands in one spot and turns round slowly, camera on the walls, tilting it now and then: "point the
 * phone round the room". Feeds `frames` frames; returns where they stood.
 */
export function simulateTurn(room: SimRoom, ingest: Pick<Ingest, 'pose' | 'point' | 'settleFloor'>, at: WorldPoint, opts: { seed?: number; noise?: number; frames?: number; turns?: number } = {}): WorldPoint {
  const rng = new SeededRandom(opts.seed ?? 7);
  const frames = opts.frames ?? 160;
  const turns = opts.turns ?? 1.15;
  for (let k = 0; k < frames; k++) {
    const head = (2 * Math.PI * turns * k) / frames + Math.sin(k * 0.3) * 0.15;
    shoot(room, ingest, rng, opts.noise ?? 0.004, 90, at.x + Math.sin(k * 0.17) * 0.1, at.y + Math.cos(k * 0.13) * 0.1, head);
  }
  ingest.settleFloor();
  return at;
}

/**
 * Carry the simulated phone once round the room, feeding every measurement to `sink`, a few frames per call of `step`.
 * Returns a function that advances the walk and says whether it has finished (so the app can animate it).
 */
export function simulateScan(room: SimRoom, ingest: Ingest, opts: SimOptions = {}): { step: (frames: number) => boolean; progress: () => number; pose: () => { x: number; y: number; heading: number } } {
  const rng = new SeededRandom(opts.seed ?? 7);
  const noise = opts.noise ?? 0.004;
  const loop = walkLoop(room.polygon, opts.inset ?? 1.0);
  const pts: WorldPoint[] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!, b = loop[(i + 1) % loop.length]!;
    const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 0.12));
    for (let k = 0; k < steps; k++) pts.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps });
  }
  const total = Math.floor(pts.length * (opts.stopAt ?? 1));
  const rays = opts.raysPerFrame ?? 90;
  let f = 0;
  let px = pts[0]!.x, py = pts[0]!.y, head = 0;
  const frame = () => {
    const p = pts[f]!;
    const nx = pts[(f + 1) % pts.length]!;
    px = p.x; py = p.y;
    // the phone looks outward at the walls, sweeping left and right as the person walks
    const walk = Math.atan2(nx.y - p.y, nx.x - p.x);
    // ...and every few steps turns to look across the room, as someone checking the furniture would
    head = walk - Math.PI / 2 + Math.sin(f * 0.21) * 1.25 + (f % 36 < 9 ? Math.PI : 0);
    shoot(room, ingest, rng, noise, rays, px, py, head);
    f++;
  };
  return {
    step: (frames: number) => { for (let k = 0; k < frames && f < total; k++) frame(); if (f >= total) ingest.settleFloor(); return f >= total; },
    progress: () => (total > 0 ? f / total : 1),
    pose: () => ({ x: px, y: py, heading: head }),
  };
}

export const rect = (w: number, h: number): WorldPolygon => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];

/** The room the "Practice scan" uses: an L-shaped classroom with a door, a cupboard and two tables. */
export function practiceRoom(): SimRoom {
  return {
    polygon: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 7 }, { x: 0, y: 7 }],
    wallHeightM: 2.9,
    doors: [{ edge: 0, from: 6.6, to: 7.6 }],
    boxes: [{ x0: 1.5, y0: 2.2, x1: 3.1, y1: 3.0, h: 0.75 }, { x0: 2.0, y0: 4.6, x1: 3.6, y1: 5.4, h: 0.75 }],
  };
}
