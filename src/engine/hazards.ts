import { CSM, FIRE, SIM, WEIDMANN } from '../constants';
import type { Hazard, Plan, WorldPoint } from '../types';
import { pointInPolygon, polygonCentroid } from '../utils/geo';
import { cellCentre, closeLinksAtDoors, type Grid } from './grid';
import { fastMarchingFlat } from './fmm';
import { dcbrt, dexp, dpow, hyp } from '../utils/dmath';

/**
 * Routing state valid from time `t` until the next epoch.
 * Hazards are deterministic given the plan, so every epoch (and its travel-time fields) is computed once and
 * shared by all Monte Carlo runs instead of being recomputed inside each run.
 */
export interface FieldEpoch {
  t: number;
  walk: Uint8Array;
  blockedExits: Set<string>;
  /** ENG-12: doors (interior or exit) locked in this epoch; nobody passes them */
  lockedDoors: Set<string>;
  /** Travel-time field per exit, indexed like `exitIds`. All Infinity for a blocked exit. */
  T: Float32Array[];
  /** ENG-07: the same for wheelchair users, with doors narrower than a wheelchair closed (absent when no door is that narrow). */
  Tchair?: Float32Array[];
  /** Inside a closed or lethal zone: walking distance (m) to the nearest floor outside it, so that people caught inside walk out. */
  escape: Float32Array | null;
  /** Walking-speed factor per cell from 'slow' zones in force (null = none). */
  slow: Float32Array | null;
  /** What the fields were made with, so that the run can remake them with the crowd taken into account (ENG-06). */
  speed: Float32Array;
  links: Uint8Array;
  diag: Uint8Array;
  chairLinks?: { links: Uint8Array; diag: Uint8Array };
  narrowExits?: Set<string>;
}

/** The travel-time field to one exit over a floor, with the exit's opening cells as sources. */
export function exitField(grid: Grid, id: string, walk: Uint8Array, speed: Float32Array, links: Uint8Array, diag: Uint8Array, scheme: 'first' | 'multi1' | 'multi2' = 'multi2'): Float32Array {
  const { rows, cols } = grid;
  const src = (grid.exits.get(id) ?? []).map((c) => c.row * cols + c.col);
  const dd = grid.doorDist.get(id) ?? [];
  const seed = src.map((c, k) => (dd[k] ?? 0) / Math.max(1e-3, speed[c]!));
  return fastMarchingFlat(walk, rows, cols, src, speed, grid.metresPerCell, links, seed, { diag, scheme });
}

interface ZoneHazard {
  activeAt: number;
  mask: Uint8Array;
  effect: 'closed' | 'slow' | 'lethal';
  speedFactor: number;
  /** seconds inside before a 'lethal' zone kills; 0 = at once */
  lethalAfterS: number;
}
export interface FireHazard {
  activeAt: number;
  x: number;
  y: number;
  /** walking distance (m) from the ignition point through open space; Infinity if unreachable */
  dist: Float32Array;
  /** absolute time at which each cell starts to burn / fills with smoke; Infinity = never */
  flameAt: Float32Array;
  smokeAt: Float32Array;
  /** share of a lethal dose per second for someone in this cell once the smoke has reached it (0 where it never does) */
  doseRate: Float32Array;
}

export interface HazardRuntime {
  epochs: FieldEpoch[];
  zones: ZoneHazard[];
  fires: FireHazard[];
  /** time at which each blocked_exit hazard fires */
  blockedExitAt: Map<string, number>;
}

/** Heat release (kW) of the design fire `s` seconds after ignition. */
export function heatRelease(s: number): number {
  return Math.min(FIRE.peakKW, FIRE.alphaKWs2 * s * s);
}

/** Flaming radius (m) `s` seconds after ignition, from the burning area. */
export function flameRadius(s: number): number {
  return Math.sqrt(heatRelease(s) / FIRE.hrrpuaKWm2 / Math.PI);
}

/** Radius reached by the smoke front, tabulated every FIRE.stepS: integrates Alpert's ceiling-jet speed as the fire grows. */
export function smokeFrontTable(): Float32Array {
  const n = Math.ceil(FIRE.maxSmokeTimeS / FIRE.stepS) + 1;
  const R = new Float32Array(n);
  const H = FIRE.ceilingHeightM;
  let r = 0.18 * H;
  for (let k = 1; k < n; k++) {
    const q = Math.max(1, heatRelease(k * FIRE.stepS));
    const u = (0.195 * dcbrt(q) * Math.sqrt(H)) / dpow(Math.max(r, 0.18 * H), 5 / 6);
    r += u * FIRE.stepS;
    R[k] = r;
  }
  return R;
}

/** First index whose value reaches `d` (the table is non-decreasing), or -1. */
function firstReaching(table: Float32Array, d: number): number {
  if (d <= table[0]!) return 0;
  if (table[table.length - 1]! < d) return -1;
  let lo = 0;
  let hi = table.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (table[mid]! >= d) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function fireOrigin(h: Hazard): WorldPoint {
  const p = h.polygonWorld ?? [];
  return p.length === 0 ? { x: 0, y: 0 } : p.length === 1 ? p[0]! : polygonCentroid(p);
}

/**
 * Route speed on open floor: full walking speed, a little less right beside a wall (so routes keep a body's clearance
 * instead of scraping corners) and the zone factor on stairs, ramps and seating.
 */
export function baseSpeedField(grid: Grid): Float32Array {
  const n = grid.rows * grid.cols;
  const out = new Float32Array(n);
  const lo = CSM.clearanceMinFactor;
  for (let i = 0; i < n; i++) {
    if (!grid.walk[i]) continue;
    const d = grid.wallDist[i]!;
    // in a gap narrower than a body the route is slow, so routes use real aisles when there are any
    const c = grid.tight[i] ? CSM.squeezeFactor : lo + (1 - lo) * Math.min(1, d / CSM.clearanceFullM);
    out[i] = WEIDMANN.v0 * c * (grid.speedFactor ? grid.speedFactor[i]! : 1);
  }
  return out;
}

export interface HazardOptions {
  /** ENG-07: links with the doors a wheelchair cannot pass closed, and the exits that are themselves too narrow */
  chair?: { links: Uint8Array; diag: Uint8Array; narrowExits: Set<string> };
  /** Penalise routes that pass close to a fire (default true). false = the V1 behaviour: only the burning cells are blocked. */
  fireAvoidance?: boolean;
}

export function buildHazardRuntime(plan: Plan, grid: Grid, exitIds: string[], opts: HazardOptions = {}): HazardRuntime {
  const avoid = opts.fireAvoidance !== false;
  const { rows, cols } = grid;
  const zones: ZoneHazard[] = [];
  const fires: FireHazard[] = [];
  const blockedExitAt = new Map<string, number>();
  const smokeTable = smokeFrontTable();

  for (const h of plan.hazards) {
    if (h.kind === 'no_go_zone' && h.polygonWorld && h.polygonWorld.length >= 3) {
      const mask = new Uint8Array(rows * cols);
      for (let i = 0; i < mask.length; i++) if (pointInPolygon(cellCentre(grid, i), h.polygonWorld)) mask[i] = 1;
      // no `effect` = a plan made before V5: lethal at once, as it always was
      const effect = h.effect ?? 'lethal';
      zones.push({
        activeAt: h.activeAtSeconds, mask, effect,
        speedFactor: Math.min(1, Math.max(0.1, h.speedFactor ?? 0.5)),
        lethalAfterS: effect === 'lethal' ? Math.max(0, h.lethalAfterS ?? 0) : 0,
      });
    } else if (h.kind === 'fire_origin') {
      const o = fireOrigin(h);
      fires.push(buildFire(grid, h.activeAtSeconds, o, smokeTable));
    } else if (h.kind === 'blocked_exit' && h.doorId) {
      const prev = blockedExitAt.get(h.doorId);
      if (prev === undefined || h.activeAtSeconds < prev) blockedExitAt.set(h.doorId, h.activeAtSeconds);
    }
  }

  // ENG-12: doors locked from a given time
  const lockAt = new Map<string, number>();
  for (const d of plan.doors) if (d.lockedFromS !== undefined && grid.doorLines.some((l) => l.id === d.id)) lockAt.set(d.id, d.lockedFromS);
  // Epoch boundaries
  const times = new Set<number>([0]);
  for (const t of lockAt.values()) times.add(t);
  for (const z of zones) times.add(z.activeAt);
  for (const t of blockedExitAt.values()) times.add(t);
  for (const f of fires) {
    times.add(f.activeAt);
    let span = 0;
    for (let i = 0; i < f.smokeAt.length; i++) if (Number.isFinite(f.smokeAt[i]!)) span = Math.max(span, f.smokeAt[i]! - f.activeAt);
    const duration = Math.min(span, FIRE.maxSmokeTimeS);
    const tick = Math.max(SIM.fireTickS, duration / SIM.fireMaxEpochs);
    for (let t = f.activeAt + tick; t <= f.activeAt + duration + tick; t += tick) times.add(Math.round(t * 1000) / 1000);
  }
  const sorted = [...times].filter((t) => t >= 0).sort((a, b) => a - b);
  const base = baseSpeedField(grid);

  const epochs: FieldEpoch[] = [];
  for (const t of sorted) {
    const walk = grid.walk.slice();
    let slow: Float32Array | null = null;
    let shut: Uint8Array | null = null;
    for (const z of zones) {
      if (t < z.activeAt) continue;
      if (z.effect === 'slow') {
        slow ??= new Float32Array(walk.length).fill(1);
        for (let i = 0; i < walk.length; i++) if (z.mask[i]) slow[i] = Math.min(slow[i]!, z.speedFactor);
      } else {
        shut ??= new Uint8Array(walk.length);
        for (let i = 0; i < walk.length; i++) if (z.mask[i] && walk[i]) { walk[i] = 0; shut[i] = 1; }
      }
    }
    const blocked = new Set<string>();
    for (const [id, at] of blockedExitAt) {
      if (t >= at) blocked.add(id); // the door line itself becomes solid for walkers (engine/agents.ts)
    }
    const locked = new Set<string>();
    for (const [id, at] of lockAt) if (t >= at) { locked.add(id); if (exitIds.includes(id)) blocked.add(id); }
    const lockedIdx = grid.doorLines.map((l, k) => (locked.has(l.id) && !l.isExit ? k : -1)).filter((k) => k >= 0);
    const open = lockedIdx.length ? closeLinksAtDoors(grid, lockedIdx) : { links: grid.links, diag: grid.diag };
    // Routing speed: full walking speed; slower in smoke and in a band around the flames so that routes bend away from them.
    let speed = base;
    if (slow) {
      speed = base.slice();
      for (let i = 0; i < speed.length; i++) speed[i] = speed[i]! * slow[i]!;
    }
    const slowBase = speed;
    const burning = fires.filter((f) => t >= f.activeAt);
    if (avoid && burning.length > 0) {
      speed = slowBase.slice();
      for (let i = 0; i < speed.length; i++) {
        if (!walk[i]) continue;
        let k = 1;
        let d = Infinity;
        for (const f of burning) {
          if (f.smokeAt[i]! <= t) k = FIRE.smokeSpeedFactor;
          d = Math.min(d, f.dist[i]! - flameRadius(t - f.activeAt));
        }
        if (d < SIM.fireAvoidBandM) k = Math.min(k, SIM.fireMinSpeedFactor + (1 - SIM.fireMinSpeedFactor) * Math.max(0, d) / SIM.fireAvoidBandM);
        speed[i] = slowBase[i]! * k;
      }
    }
    const field = (id: string, links: Uint8Array, diag: Uint8Array) => (blocked.has(id) ? new Float32Array(rows * cols).fill(Infinity) : exitField(grid, id, walk, speed, links, diag));
    const T = exitIds.map((id) => field(id, open.links, open.diag));
    const chair = opts.chair;
    const chairOpen = chair && lockedIdx.length ? closeLinksAtDoors(grid, lockedIdx, chair) : chair;
    const Tchair = chair && chairOpen ? exitIds.map((id) => (chair.narrowExits.has(id) ? new Float32Array(rows * cols).fill(Infinity) : field(id, chairOpen.links, chairOpen.diag))) : undefined;
    // The way out of a closed zone for whoever is inside when it closes. They head for the edge from which an exit can
    // still be reached soonest (walking distance through the zone plus the onward journey), not merely the nearest edge,
    // which might be on the side that is now cut off.
    let escape: Float32Array | null = null;
    if (shut) {
      const region = shut.slice();
      const src: number[] = [];
      const onward: number[] = [];
      for (let i = 0; i < region.length; i++) {
        if (!shut[i]) continue;
        const c = i % cols;
        const nb = [c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols];
        for (const j of nb) {
          if (j < 0 || j >= region.length || !walk[j] || region[j]) continue;
          region[j] = 1;
          let best = Infinity;
          for (const f of T) if (f[j]! < best) best = f[j]!;
          src.push(j);
          onward.push(best * WEIDMANN.v0); // seconds at walking speed -> metres, the unit of this field
        }
      }
      const usable = src.filter((_, k) => onward[k]! < Infinity);
      if (usable.length > 0) escape = fastMarchingFlat(region, rows, cols, usable, 1, grid.metresPerCell, grid.links, onward.filter((v) => v < Infinity), { diag: grid.diag });
      else if (src.length > 0) escape = fastMarchingFlat(region, rows, cols, src, 1, grid.metresPerCell, grid.links, undefined, { diag: grid.diag });
    }
    epochs.push({ t, walk, blockedExits: blocked, lockedDoors: locked, T, Tchair, escape, slow, speed, links: open.links, diag: open.diag, chairLinks: chairOpen, narrowExits: chair?.narrowExits });
  }
  return { epochs, zones, fires, blockedExitAt };
}

/** Walking distances, flame arrival and smoke arrival for one fire. Both fronts follow open space, never through walls. */
function buildFire(grid: Grid, activeAt: number, o: WorldPoint, smokeTable: Float32Array): FireHazard {
  const { rows, cols } = grid;
  const n = rows * cols;
  // nearest walkable cell to the ignition point
  let src = -1;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    if (!grid.walk[i]) continue;
    const c = cellCentre(grid, i);
    const d = hyp(c.x - o.x, c.y - o.y);
    if (d < best) { best = d; src = i; }
  }
  const dist = new Float32Array(n).fill(Infinity);
  const flameAt = new Float32Array(n).fill(Infinity);
  const smokeAt = new Float32Array(n).fill(Infinity);
  if (src >= 0) {
    const g = fastMarchingFlat(grid.walk, rows, cols, [src], 1, grid.metresPerCell, grid.links, undefined, { diag: grid.diag }); // speed 1 m/s: seconds are metres
    const flame = new Float32Array(Math.ceil(FIRE.maxSmokeTimeS / FIRE.stepS) + 1);
    for (let k = 0; k < flame.length; k++) flame[k] = flameRadius(k * FIRE.stepS);
    for (let i = 0; i < n; i++) {
      dist[i] = g[i]!;
      if (!Number.isFinite(g[i]!)) continue;
      const kf = firstReaching(flame, g[i]!);
      if (kf >= 0) flameAt[i] = activeAt + kf * FIRE.stepS;
      const ks = firstReaching(smokeTable, g[i]!);
      if (ks >= 0) smokeAt[i] = activeAt + ks * FIRE.stepS;
    }
  }
  // the dose rate depends only on how far the cell is from the fire, so it is worked out once here, not on every step
  const doseRate = new Float32Array(n);
  const far = 1 / FIRE.doseFarS;
  const near = 1 / FIRE.doseNearS;
  for (let i = 0; i < n; i++) if (Number.isFinite(smokeAt[i]!)) doseRate[i] = far + (near - far) * dexp(-dist[i]! / FIRE.doseDecayM);
  return { activeAt, x: o.x, y: o.y, dist, flameAt, smokeAt, doseRate };
}

/** Just the fires of a plan (no routing fields): used by the preview to draw flames and smoke spreading. */
export function buildFires(plan: Plan, grid: Grid): FireHazard[] {
  const table = smokeFrontTable();
  return plan.hazards.filter((h) => h.kind === 'fire_origin').map((h) => buildFire(grid, h.activeAtSeconds, fireOrigin(h), table));
}

/** Index of the epoch in force at time t. */
export function epochIndexAt(rt: HazardRuntime, t: number): number {
  let lo = 0;
  let hi = rt.epochs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rt.epochs[mid]!.t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Is a person in `cellIdx` inside a zone that kills at once, or in flames, at time t? (Immediately fatal.) */
export function inHazard(rt: HazardRuntime, _x: number, _y: number, cellIdx: number, t: number): boolean {
  for (const z of rt.zones) if (z.effect === 'lethal' && z.lethalAfterS <= 0 && t >= z.activeAt && z.mask[cellIdx]) return true;
  for (const f of rt.fires) if (t >= f.activeAt && f.flameAt[cellIdx]! <= t) return true;
  return false;
}

/** Share of a lethal dose per second from 'lethal after N seconds' zones that contain this cell now. */
export function zoneDoseRate(rt: HazardRuntime, cellIdx: number, t: number): number {
  let rate = 0;
  for (const z of rt.zones) if (z.effect === 'lethal' && z.lethalAfterS > 0 && t >= z.activeAt && z.mask[cellIdx]) rate += 1 / z.lethalAfterS;
  return rate;
}

/** Share of a lethal dose accumulated per second by someone standing in this cell now (0 if there is no smoke). */
export function smokeDoseRate(rt: HazardRuntime, cellIdx: number, t: number): number {
  let rate = 0;
  for (const f of rt.fires) {
    if (t < f.activeAt || f.smokeAt[cellIdx]! > t) continue;
    if (f.doseRate[cellIdx]! > rate) rate = f.doseRate[cellIdx]!;
  }
  return rate;
}
