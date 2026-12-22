import { CSM, FIRE, SIM, WEIDMANN } from '../constants';
import type { Hazard, Plan, WorldPoint } from '../types';
import { pointInPolygon, polygonCentroid } from '../utils/geo';
import { cellCentre, closeLinksAtDoors, type Grid } from './grid';
import { fastMarchingFlat } from './fmm';
import { hazardLeadS } from './reaction';
import { spacesOf } from './spaces';
import { buildFire, flameRadius, heatNow, heatRadius, speedInSmoke, type FireHazard } from './fire';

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
  /** The same for somebody who has met the hazards but not a blocked exit, which still looks open until it is found shut. */
  believed: Float32Array[];
  believedChair?: Float32Array[];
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
export interface HazardRuntime {
  epochs: FieldEpoch[];
  zones: ZoneHazard[];
  fires: FireHazard[];
  /** for each danger that can be seen: when it starts, the cells of the rooms it is in, and how many seconds sooner than the rest of the room somebody in this cell sets off */
  seen: { activeAt: number; inRoom: Uint8Array; lead: Float32Array }[];
  /** time at which each blocked_exit hazard fires */
  blockedExitAt: Map<string, number>;
  /** travel-time fields of the building as people remember it, before anything went wrong */
  plain: Float32Array[];
  plainChair?: Float32Array[];
  /** what those were made with, so that the run can remake them with the crowd taken into account */
  plainSpeed: Float32Array;
  plainChairDoors?: HazardOptions['chair'];
  /** per room: from when a fire, its smoke or a closed zone can be seen there */
  seenFrom: Float64Array;
  /** there is a fire, a zone or a locked inner door that people have to find out about */
  toLearn: boolean;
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

/** From when each blocked exit is shut, each door that is locked from a given time (ENG-12), and both together. */
function shutTimes(plan: Plan, grid: Grid): { blockedExitAt: Map<string, number>; lockAt: Map<string, number>; shutAt: Map<string, number> } {
  const blockedExitAt = new Map<string, number>();
  for (const h of plan.hazards) if (h.kind === 'blocked_exit' && h.doorId) blockedExitAt.set(h.doorId, Math.min(h.activeAtSeconds, blockedExitAt.get(h.doorId) ?? Infinity));
  const lockAt = new Map<string, number>();
  for (const d of plan.doors) if (d.lockedFromS !== undefined && grid.doorLines.some((l) => l.id === d.id)) lockAt.set(d.id, d.lockedFromS);
  const shutAt = new Map(blockedExitAt);
  for (const [id, t] of lockAt) shutAt.set(id, Math.min(t, shutAt.get(id) ?? Infinity));
  return { blockedExitAt, lockAt, shutAt };
}

/** The head start of the people close to a danger, by walking distance, in the room or rooms it is in. */
function headStart(grid: Grid, inside: (cell: number) => boolean, dist: Float32Array): { inRoom: Uint8Array; lead: Float32Array } {
  const { spaceOf } = spacesOf(grid);
  const rooms = new Set<number>();
  for (let i = 0; i < spaceOf.length; i++) if (spaceOf[i]! >= 0 && inside(i)) rooms.add(spaceOf[i]!);
  const inRoom = Uint8Array.from(dist, (_, i) => (rooms.has(spaceOf[i]!) ? 1 : 0));
  return { inRoom, lead: Float32Array.from(dist, (d, i) => (inRoom[i] ? hazardLeadS(d) : 0)) };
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
  const { blockedExitAt, lockAt, shutAt } = shutTimes(plan, grid);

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
    }
  }
  fires.push(...buildFires(plan, grid, shutAt));
  // Epoch boundaries
  const times = new Set<number>([0]);
  for (const t of lockAt.values()) times.add(t);
  for (const z of zones) times.add(z.activeAt);
  for (const t of blockedExitAt.values()) times.add(t);
  for (const f of fires) {
    // the flames grow for `growth` seconds, and each room's smoke comes down at its own moment
    times.add(f.activeAt);
    const growth = Math.min(FIRE.maxSmokeTimeS, Math.sqrt(FIRE.peakKW / FIRE.alphaKWs2));
    const tick = Math.max(SIM.fireTickS, growth / SIM.fireMaxEpochs);
    for (let t = f.activeAt + tick; t <= f.activeAt + growth + tick; t += tick) times.add(Math.round(t * 1000) / 1000);
    for (const t of f.untenableAt) if (Number.isFinite(t)) times.add(f.activeAt + Math.ceil((t - f.activeAt) / tick) * tick);
  }
  const sorted = [...times].filter((t) => t >= 0).sort((a, b) => a - b);
  const base = baseSpeedField(grid);

  const epochs: FieldEpoch[] = [];
  for (const [k, t] of sorted.entries()) {
    const until = sorted[k + 1] ?? Infinity;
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
    // Nobody walks into the flames or the heat beside them; whoever is already that close walks out of it. A fire that
    // runs out of air shrinks, but floor that has burnt stays closed: `inHazard` goes on counting it as deadly.
    const burning = fires.filter((f) => t >= f.activeAt);
    if (avoid) for (const f of burning) {
      const r = heatRadius(heatNow(f, t));
      shut ??= new Uint8Array(walk.length);
      for (let i = 0; i < walk.length; i++) if (walk[i] && (f.dist[i]! <= r || f.flameAt[i]! < until)) { walk[i] = 0; shut[i] = 1; }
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
    if (avoid && burning.length > 0) {
      speed = slowBase.slice();
      for (let i = 0; i < speed.length; i++) {
        if (!walk[i]) continue;
        let k = 1;
        let d = Infinity;
        for (const f of burning) {
          if (f.smokeAt[i]! <= t) k = Math.min(k, speedInSmoke([f], i, t, WEIDMANN.v0) / WEIDMANN.v0);
          d = Math.min(d, f.dist[i]! - flameRadius(heatNow(f, t)));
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
    const believed = blocked.size ? exitIds.map((id, e) => (blocked.has(id) ? exitField(grid, id, walk, speed, open.links, open.diag) : T[e]!)) : T;
    const believedChair = blocked.size && chair && chairOpen && Tchair
      ? exitIds.map((id, e) => (blocked.has(id) && !chair.narrowExits.has(id) ? exitField(grid, id, walk, speed, chairOpen.links, chairOpen.diag) : Tchair[e]!)) : Tchair;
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
    epochs.push({ t, walk, blockedExits: blocked, lockedDoors: locked, T, Tchair, believed, believedChair, escape, slow, speed, links: open.links, diag: open.diag, chairLinks: chairOpen, narrowExits: chair?.narrowExits });
  }
  const seen: HazardRuntime['seen'] = fires.map((f) => ({ activeAt: f.activeAt, ...headStart(grid, (i) => spacesOf(grid).spaceOf[i] === f.space, f.dist) }));
  for (const z of zones) {
    if (z.effect === 'slow') continue; // a slippery floor alarms nobody
    const src = Array.from(z.mask.keys()).filter((i) => z.mask[i] && grid.walk[i]);
    if (src.length) seen.push({ activeAt: z.activeAt, ...headStart(grid, (i) => z.mask[i] === 1, fastMarchingFlat(grid.walk, rows, cols, src, 1, grid.metresPerCell, grid.links, undefined, { diag: grid.diag })) });
  }
  // The building as people remember it: no fire, no closed floor, no blocked exit. Everybody sets out on this and learns
  // the rest on the way (engine/run.ts). The same arrays as the first epoch when there is nothing to learn.
  const changes = zones.length > 0 || fires.length > 0 || lockAt.size > 0 || blockedExitAt.size > 0;
  const plain = changes ? exitIds.map((id) => exitField(grid, id, grid.walk, base, grid.links, grid.diag)) : epochs[0]!.T;
  const chair = opts.chair;
  const plainChair = changes && chair ? exitIds.map((id) => (chair.narrowExits.has(id) ? new Float32Array(rows * cols).fill(Infinity) : exitField(grid, id, grid.walk, base, chair.links, chair.diag))) : epochs[0]!.Tchair;
  // where a hazard can be seen from: the rooms it is in, from the moment it is there
  const { spaceOf, count } = spacesOf(grid);
  const seenFrom = new Float64Array(count).fill(Infinity);
  for (const f of fires) for (let q = 0; q < count; q++) seenFrom[q] = Math.min(seenFrom[q]!, f.cueAt[q]!);
  for (const z of zones) for (let i = 0; i < z.mask.length; i++) if (z.mask[i] && spaceOf[i]! >= 0) seenFrom[spaceOf[i]!] = Math.min(seenFrom[spaceOf[i]!]!, z.activeAt);
  return { epochs, zones, fires, seen, blockedExitAt, plain, plainChair, plainSpeed: base, plainChairDoors: chair, seenFrom, toLearn: zones.length > 0 || fires.length > 0 || lockAt.size > 0 };
}

/** Just the fires of a plan (no routing fields): what the simulation burns, and what is drawn. */
export function buildFires(plan: Plan, grid: Grid, shutAt = shutTimes(plan, grid).shutAt): FireHazard[] {
  return plan.hazards.filter((h) => h.kind === 'fire_origin').map((h) => buildFire(plan, grid, h.activeAtSeconds, fireOrigin(h), shutAt));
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

