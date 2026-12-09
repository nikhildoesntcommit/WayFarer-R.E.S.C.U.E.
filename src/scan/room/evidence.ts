/**
 * Room scan, step 1: collecting evidence (V4).
 *
 * Whatever the sensor is (a depth image, AR hit-test rays, or the crosshair of a tilted phone), every measurement is the
 * same thing: "from HERE I saw a surface THERE". Each one is filed, seen from above, as
 *   - wall evidence   : the surface is well above the floor (above most furniture),
 *   - high evidence   : the surface is above the head of a door and below any ceiling of a room people use: it is a
 *                       wall even where tall cupboards hide the wall band, but it is solid over a doorway,
 *   - low evidence    : the surface is between the floor and table height (furniture, or the foot of a wall),
 *   - floor evidence  : the surface is the floor,
 *   - free evidence   : the straight line from the sensor to the surface is empty space.
 * Nothing else is kept, so a long scan does not grow without limit and no picture ever leaves the scan screen.
 */
export const EV = {
  cellM: 0.05, // wall, low and floor evidence
  freeCellM: 0.1, // free-space evidence
  floorBandM: 0.12, // |height| below this is floor
  lowTopM: 1.1, // up to here: furniture height
  wallBottomM: 1.25, // from here up: wall band (above furniture, below most door heads)
  wallTopM: 1.95, // below the head of a door, so a doorway shows as a gap in the wall
  highBottomM: 2.15, // above the head of a door (2.1 m) ...
  highTopM: 2.35, // ... and below the lowest ceiling a room may have (2.4 m, NBC 2016 for kitchens and bathrooms)
  maxRangeM: 6, // depth beyond this is too noisy to file
  minRangeM: 0.25,
} as const;

export type SampleKind = 'wall' | 'high' | 'low' | 'floor';

const OFF = 20000;
export const cellKey = (ix: number, iy: number): number => (ix + OFF) * 65536 + (iy + OFF);
export const keyX = (k: number): number => Math.floor(k / 65536) - OFF;
export const keyY = (k: number): number => (k % 65536) - OFF;

export interface WallCell {
  n: number; sx: number; sy: number;
  /** the shortest distance (seen from above) it was measured from, while scanning (not kept in saved evidence) */
  r?: number;
}

export class Evidence {
  wall = new Map<number, WallCell>();
  /** surfaces above door height: walls behind tall furniture (used to place walls, never to find doorways) */
  high = new Map<number, WallCell>();
  low = new Map<number, number>();
  floor = new Map<number, number>();
  free = new Map<number, number>();
  /** where the sensor has been (decimated), plan coordinates */
  path: { x: number; y: number }[] = [];
  samples = 0;
  minX = Infinity;
  minY = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;

  /** One measurement seen from above: sensor at (ox, oy), surface at (x, y), of the given kind. */
  add(ox: number, oy: number, x: number, y: number, kind: SampleKind, weight = 1): void {
    if (!Number.isFinite(x + y + ox + oy)) return;
    this.samples++;
    if (x < this.minX) this.minX = x;
    if (y < this.minY) this.minY = y;
    if (x > this.maxX) this.maxX = x;
    if (y > this.maxY) this.maxY = y;
    const k = cellKey(Math.floor(x / EV.cellM), Math.floor(y / EV.cellM));
    if (kind === 'wall' || kind === 'high') {
      const m = kind === 'wall' ? this.wall : this.high;
      const c = m.get(k);
      const range = Math.hypot(x - ox, y - oy);
      if (c) { c.n += weight; c.sx += x * weight; c.sy += y * weight; if (!(c.r! <= range)) c.r = range; } else m.set(k, { n: weight, sx: x * weight, sy: y * weight, r: range });
    } else if (kind === 'low') this.low.set(k, (this.low.get(k) ?? 0) + weight);
    else this.floor.set(k, (this.floor.get(k) ?? 0) + weight);
    // the ray up to a little short of the surface is free space
    const dx = x - ox;
    const dy = y - oy;
    const len = Math.hypot(dx, dy);
    const stop = len - 0.15;
    if (stop > 0) {
      const n = Math.ceil(stop / EV.freeCellM);
      let last = -1;
      for (let i = 0; i <= n; i++) {
        const t = (i / Math.max(1, n)) * (stop / len);
        const fk = cellKey(Math.floor((ox + dx * t) / EV.freeCellM), Math.floor((oy + dy * t) / EV.freeCellM));
        if (fk === last) continue;
        last = fk;
        this.free.set(fk, (this.free.get(fk) ?? 0) + 1);
      }
    }
  }

  /** Record where the sensor is (kept at most every 0.25 m). */
  visit(x: number, y: number): void {
    const l = this.path[this.path.length - 1];
    if (!l || Math.hypot(l.x - x, l.y - y) >= 0.25) this.path.push({ x, y });
  }

  isFree(x: number, y: number, min = 2): boolean {
    return (this.free.get(cellKey(Math.floor(x / EV.freeCellM), Math.floor(y / EV.freeCellM))) ?? 0) >= min;
  }

  /** Is there a surface at any height in the cell under (x, y)? */
  surfaceAt(x: number, y: number): boolean {
    const k = cellKey(Math.floor(x / EV.cellM), Math.floor(y / EV.cellM));
    return (this.wall.get(k)?.n ?? 0) >= 0.3 || (this.low.get(k) ?? 0) >= 0.6;
  }

  /** Is there wall-band (or, if asked, low or above-door) evidence within `r` cells of (x, y)? */
  hasSurface(x: number, y: number, r = 2, includeLow = true, includeHigh = false): boolean {
    const ix = Math.floor(x / EV.cellM);
    const iy = Math.floor(y / EV.cellM);
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++) {
        const k = cellKey(ix + a, iy + b);
        if (this.wall.has(k) || (includeLow && (this.low.get(k) ?? 0) >= 1) || (includeHigh && this.high.has(k))) return true;
      }
    return false;
  }
}

/**
 * Files 3-D measurements (y up, metres, any origin) into an Evidence. The floor height is not trusted from the device:
 * it is found from the data (the level where most of the low points lie) once enough of the floor has been seen.
 * Plan coordinates: x = world x, y = -world z (a proper rotation seen from above, as the corner-tap AR scan uses).
 */
export class Ingest {
  readonly evidence = new Evidence();
  floorY: number | null = null;
  private buffer: number[] = [];
  private lowHist = new Map<number, number>();
  private lowCount = 0;
  constructor(private readonly floorAfter = 1200) {}

  /** Sensor at (cx, cy, cz), surface at (px, py, pz). */
  point(cx: number, cy: number, cz: number, px: number, py: number, pz: number): void {
    const range = Math.hypot(px - cx, py - cy, pz - cz);
    if (!(range >= EV.minRangeM && range <= EV.maxRangeM)) return;
    if (this.floorY === null) {
      this.buffer.push(cx, cy, cz, px, py, pz);
      if (py < cy - 0.6) {
        const b = Math.round(py / 0.04);
        this.lowHist.set(b, (this.lowHist.get(b) ?? 0) + 1);
        this.lowCount++;
      }
      if (this.lowCount >= this.floorAfter || this.buffer.length > 6 * 60000) this.settleFloor();
      return;
    }
    this.file(cx, cy, cz, px, py, pz);
  }

  /** Decide the floor height now (called automatically; call it yourself when the scan ends early). */
  settleFloor(): void {
    if (this.floorY !== null) return;
    // the floor is the LOWEST strong level: a table top can collect as many points as the floor does
    const smooth = (b: number) => (this.lowHist.get(b) ?? 0) + (this.lowHist.get(b - 1) ?? 0) + (this.lowHist.get(b + 1) ?? 0);
    let top = 0;
    for (const b of this.lowHist.keys()) top = Math.max(top, smooth(b));
    // a level is a sharp peak: more points than at the levels beside it, and well above those 8 or 16 cm away. The sides
    // of desks make a ramp of points up to the desk tops, which can outnumber a floor mostly hidden by the desks (in
    // a classroom seen from its middle the floor had 96 points against 400 on the desk tops, and the ramp settled the
    // floor at 0.64 m); a ramp is not a peak.
    let best: number | null = null;
    for (const b of this.lowHist.keys()) {
      const v = smooth(b);
      if (v < 0.1 * top || v < smooth(b - 1) || v < smooth(b + 1)) continue;
      const raw = (k: number) => this.lowHist.get(k) ?? 0;
      const sharp = Math.max(raw(b - 1), raw(b), raw(b + 1)) >= 1.5 * Math.max(raw(b - 2), raw(b + 2)) || v >= 1.2 * Math.max(smooth(b - 4), smooth(b + 4));
      if (!sharp) continue;
      if (best === null || b < best) best = b;
    }
    if (best === null) for (const b of this.lowHist.keys()) if (smooth(b) >= 0.35 * top && (best === null || b < best)) best = b;
    // the centre of the peak, not its highest 4 cm bin
    if (best !== null) {
      let w = 0, m = 0;
      for (let d = -1; d <= 1; d++) { const n = this.lowHist.get(best + d) ?? 0; w += n; m += n * (best + d); }
      this.floorY = (w > 0 ? m / w : best) * 0.04;
    } else this.floorY = 0;
    const buf = this.buffer;
    this.buffer = [];
    for (let i = 0; i + 5 < buf.length; i += 6) this.file(buf[i]!, buf[i + 1]!, buf[i + 2]!, buf[i + 3]!, buf[i + 4]!, buf[i + 5]!);
  }

  private file(cx: number, _cy: number, cz: number, px: number, py: number, pz: number): void {
    const h = py - this.floorY!;
    let kind: SampleKind;
    if (Math.abs(h) <= EV.floorBandM) kind = 'floor';
    else if (h > EV.floorBandM && h <= EV.lowTopM) kind = 'low';
    else if (h >= EV.wallBottomM && h <= EV.wallTopM) kind = 'wall';
    else if (h >= EV.highBottomM && h <= EV.highTopM) kind = 'high';
    else return; // between the bands, the ceiling, or below the floor (noise, a stairwell)
    // depth error grows with the square of the distance, so a near measurement counts for more than a far one
    const range = Math.hypot(px - cx, pz - cz);
    this.evidence.add(cx, -cz, px, -pz, kind, Math.min(1, Math.max(0.08, (2.5 / Math.max(0.5, range)) ** 2)));
  }

  pose(cx: number, cz: number): void {
    this.evidence.visit(cx, -cz);
  }
}
