/**
 * The fire and what it does to people: a two-zone model of every room the smoke can reach.
 *
 * The flames follow a t-squared design fire. The plume above them fills a layer of hot smoke under the ceiling
 * (NISTIR 5516, the plume relation used for smoke management), and the layer of each room comes down as it fills. Once it
 * is below the head of a doorway the smoke runs through into the next room. Inside the layer people walk more slowly
 * (Purser 2003, from Jin's experiments) and take up a dose of carbon monoxide and heat; near the flames they take up
 * radiant heat. Everything here is deterministic given the plan, so it is worked out once and shared by every trial.
 */
import { FIRE, ROOM_HEIGHT } from '../constants';
import type { Plan, WorldPoint } from '../types';
import { dcbrt, dpow, hyp } from '../utils/dmath';
import { fastMarchingFlat } from './fmm';
import { cellCentre, cellOfPoint, type Grid } from './grid';
import { spacesOf } from './spaces';

/** What the smoke layer of one room is like, second by second after ignition (index = whole seconds). */
export interface RoomLayer {
  /** height of the underside of the smoke above the floor, m */
  heightM: Float32Array;
  /** temperature of the layer, °C */
  tempC: Float32Array;
  /** walking speed inside the layer as a share of free speed */
  speedShare: Float32Array;
  /** share of an incapacitating dose per second, breathing the layer (carbon monoxide and hot gas) */
  dosePerS: Float32Array;
  /** heat radiated down by the layer, kW/m² */
  fluxKWm2: Float32Array;
}

export interface FireHazard {
  activeAt: number;
  x: number;
  y: number;
  /** the room the fire is in (index into spacesOf(grid)), -1 if none */
  space: number;
  spaceOf: Int32Array;
  /** walking distance (m) from the ignition point through open space; Infinity if unreachable */
  dist: Float32Array;
  /** absolute time at which each cell starts to burn; Infinity = never */
  flameAt: Float32Array;
  /** absolute time at which smoke is first seen under the ceiling here; Infinity = never */
  ceilingAt: Float32Array;
  /** absolute time at which the smoke is down to head height here; Infinity = never */
  smokeAt: Float32Array;
  layers: RoomLayer[];
  /** per room: absolute time at which the fire can first be noticed there (flames in the same room, or smoke coming in) */
  cueAt: Float64Array;
  /** per room: absolute time at which conditions stop being tenable (smoke at head height, or a layer hot enough to burn) */
  untenableAt: Float64Array;
}

/** Heat release (kW) of the design fire `s` seconds after ignition. */
export function heatRelease(s: number): number {
  return s <= 0 ? 0 : Math.min(FIRE.peakKW, FIRE.alphaKWs2 * s * s);
}

/** Flaming radius (m) `s` seconds after ignition, from the burning area. */
export function flameRadius(s: number): number {
  return Math.sqrt(heatRelease(s) / FIRE.hrrpuaKWm2 / Math.PI);
}

/** Radiant heat (kW/m²) at `d` metres from a fire of `q` kW: a point source in open air. */
export function radiantFlux(q: number, d: number): number {
  return (FIRE.radiativeFraction * q) / (4 * Math.PI * Math.max(0.1, d) * Math.max(0.1, d));
}

/** Distance (m) from the fire inside which nobody will walk: the flames themselves, or heat above FIRE.impassableFlux. */
export function heatRadius(s: number): number {
  return Math.max(FIRE.minClearanceM, flameRadius(s) + 0.1, Math.sqrt((FIRE.radiativeFraction * heatRelease(s)) / (4 * Math.PI * FIRE.impassableFlux)));
}

/** Share of an incapacitating dose per second from a radiant flux q (kW/m²); none below the tolerance limit. */
export function radiantDose(q: number): number {
  return q < FIRE.toleranceFlux ? 0 : dpow(q, 4 / 3) / FIRE.radiantDoseMin / 60;
}

/** Mass of smoke (kg/s) the plume delivers to a layer whose underside is `z` metres above the fire (NISTIR 5516). */
export function plumeFlow(q: number, z: number): number {
  const qc = (1 - FIRE.radiativeFraction) * q;
  if (qc <= 0) return 0;
  return 0.071 * dcbrt(qc) * dpow(Math.max(0.1, z), 5 / 3) + 0.0018 * qc;
}

/** Walking speed in smoke as a share of free speed, from its optical density per metre (Purser 2003, fitted to Jin). */
export function smokeSpeedShare(opticalDensity: number): number {
  return Math.min(1, Math.max(0, 1.236 - 1.738 * Math.min(0.55, opticalDensity)));
}

/** Radius reached by the smoke under the ceiling, tabulated every FIRE.stepS (Alpert's ceiling-jet speed as the fire grows). */
export function smokeFrontTable(ceilingM: number = ROOM_HEIGHT.defaultM): Float32Array {
  const n = Math.ceil(FIRE.maxSmokeTimeS / FIRE.stepS) + 1;
  const R = new Float32Array(n);
  const H = ceilingM;
  let r = 0.18 * H;
  for (let k = 1; k < n; k++) {
    const q = Math.max(1, heatRelease(k * FIRE.stepS));
    r += ((0.195 * dcbrt(q) * Math.sqrt(H)) / dpow(Math.max(r, 0.18 * H), 5 / 6)) * FIRE.stepS;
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

/** Floor-to-ceiling height of every room (m): the room's own if it has one, else the level's, else the default. */
export function roomHeights(plan: Pick<Plan, 'rooms' | 'container'>, grid: Grid): Float64Array {
  const { spaceOf, count } = spacesOf(grid);
  const H = new Float64Array(count).fill(clampHeight(plan.container?.heightM ?? ROOM_HEIGHT.defaultM));
  for (const r of plan.rooms ?? []) {
    if (r.heightM === undefined) continue;
    const c = cellOfPoint(grid, r.at.x, r.at.y);
    const s = c ? spaceOf[c.row * grid.cols + c.col]! : -1;
    if (s >= 0) H[s] = clampHeight(r.heightM);
  }
  return H;
}
const clampHeight = (h: number): number => Math.min(ROOM_HEIGHT.maxM, Math.max(ROOM_HEIGHT.minM, h));

export interface Doorway { a: number; b: number; widthM: number }
export interface FillInput { areas: ArrayLike<number>; heights: ArrayLike<number>; doorways: Doorway[]; fireSpace: number }

const AMBIENT_K = 293;
const CP = 1.0; // kJ/(kg K)
const GAS = 353; // kg K / m³: density of air times its absolute temperature at one atmosphere

/**
 * The smoke layers of connected rooms, filled by one fire. Each room holds a mass of smoke and the heat in it; together they
 * give the layer's temperature and volume, and the volume over the floor area gives its depth. Doors to the outside
 * are taken as shut, so no smoke is lost: the cautious case.
 */
export function fillRooms({ areas, heights, doorways, fireSpace }: FillInput): RoomLayer[] {
  const S = areas.length;
  const secs = FIRE.maxSmokeTimeS + 1;
  const out: RoomLayer[] = Array.from({ length: S }, () => ({
    heightM: new Float32Array(secs), tempC: new Float32Array(secs).fill(AMBIENT_K - 273), speedShare: new Float32Array(secs).fill(1),
    dosePerS: new Float32Array(secs), fluxKWm2: new Float32Array(secs),
  }));
  const mass = new Float64Array(S);
  const heat = new Float64Array(S); // kJ above ambient
  const fuel = new Float64Array(S); // kg of burnt fuel whose products are in the layer
  const z = Float64Array.from(heights);
  const per = Math.max(1, Math.round(1 / FIRE.stepS));
  const dt = 1 / per;
  const note = (k: number): void => {
    for (let s = 0; s < S; s++) {
      const L = out[s]!;
      L.heightM[k] = z[s]!;
      if (mass[s]! < 1e-6) continue;
      const T = AMBIENT_K + heat[s]! / (mass[s]! * CP);
      const volume = Math.max(1e-3, Math.min((mass[s]! * T) / GAS, areas[s]! * heights[s]!));
      const perM3 = fuel[s]! / volume; // kg of burnt fuel per m³ of smoke
      const coPpm = ((perM3 * FIRE.coYield * 1000) / 28) * 24.45 * 1000 * (T / 298); // g/m³ -> mol/m³ -> volume share
      const c = T - 273;
      L.tempC[k] = c;
      L.speedShare[k] = smokeSpeedShare((FIRE.extinctionM2kg * FIRE.sootYield * perM3) / 2.303);
      L.dosePerS[k] = (2.764e-5 * dpow(Math.max(1e-9, coPpm), 1.036) + dpow(Math.max(1, c), 3.4) / 5e7) / 60;
      L.fluxKWm2[k] = 5.67e-11 * (T * T * T * T - AMBIENT_K ** 4);
    }
  };
  note(0);
  for (let k = 1; k < secs; k++) {
    for (let q = 0; q < per; q++) {
      const t = k - 1 + (q + 0.5) * dt;
      const Q = heatRelease(t);
      if (fireSpace >= 0) {
        mass[fireSpace] = mass[fireSpace]! + plumeFlow(Q, z[fireSpace]!) * dt;
        heat[fireSpace] = heat[fireSpace]! + (1 - FIRE.radiativeFraction) * (1 - FIRE.wallLoss) * Q * dt;
        fuel[fireSpace] = fuel[fireSpace]! + (Q / FIRE.heatOfCombustionKJkg) * dt;
      }
      // through doorways: from the deeper layer to the shallower one, over the part of the opening that is in smoke
      for (const d of doorways) {
        const [s, n] = z[d.a]! <= z[d.b]! ? [d.a, d.b] : [d.b, d.a];
        const depth = FIRE.doorHeadM - z[s]!;
        if (depth <= 0 || mass[s]! <= 0) continue;
        const back = Math.max(0, FIRE.doorHeadM - z[n]!);
        const flow = Math.min(mass[s]! * 0.2, 0.5 * d.widthM * (depth * Math.sqrt(depth) - back * Math.sqrt(back)) * dt);
        if (flow <= 0) continue;
        const share = flow / mass[s]!;
        for (const v of [mass, heat, fuel]) { const moved = v[s]! * share; v[s] = v[s]! - moved; v[n] = v[n]! + moved; }
      }
      for (let s = 0; s < S; s++) {
        if (mass[s]! <= 0) continue;
        const volume = (mass[s]! * AMBIENT_K + heat[s]! / CP) / GAS;
        z[s] = Math.max(FIRE.lowestLayerM, heights[s]! - volume / areas[s]!);
      }
    }
    note(k);
  }
  return out;
}

/** The doors inside the building, as openings between two rooms. */
export function doorwaysOf(grid: Grid): Doorway[] {
  const { spaceOf } = spacesOf(grid);
  const at = (x: number, y: number): number => {
    const c = cellOfPoint(grid, x, y);
    return c ? spaceOf[c.row * grid.cols + c.col]! : -1;
  };
  const out: Doorway[] = [];
  for (const d of grid.doorLines) {
    if (d.isExit) continue;
    const mx = (d.ax + d.bx) / 2;
    const my = (d.ay + d.by) / 2;
    const side = (dir: 1 | -1): number => {
      for (let r = 0.2; r <= 1; r += 0.1) { const s = at(mx + dir * d.nx * r, my + dir * d.ny * r); if (s >= 0) return s; }
      return -1;
    };
    const a = side(1);
    const b = side(-1);
    if (a >= 0 && b >= 0 && a !== b) out.push({ a, b, widthM: d.widthM });
  }
  return out;
}

/** One fire in one building: where it burns, how the smoke of each room comes down, and when each room stops being survivable. */
export function buildFire(plan: Pick<Plan, 'rooms' | 'container'>, grid: Grid, activeAt: number, o: WorldPoint): FireHazard {
  const { rows, cols } = grid;
  const n = rows * cols;
  let src = -1;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    if (!grid.walk[i]) continue;
    const c = cellCentre(grid, i);
    const d = hyp(c.x - o.x, c.y - o.y);
    if (d < best) { best = d; src = i; }
  }
  const { spaceOf, count } = spacesOf(grid);
  const dist = new Float32Array(n).fill(Infinity);
  const flameAt = new Float32Array(n).fill(Infinity);
  const ceilingAt = new Float32Array(n).fill(Infinity);
  const smokeAt = new Float32Array(n).fill(Infinity);
  const cueAt = new Float64Array(count).fill(Infinity);
  const untenableAt = new Float64Array(count).fill(Infinity);
  if (src < 0) return { activeAt, x: o.x, y: o.y, space: -1, spaceOf, dist, flameAt, ceilingAt, smokeAt, layers: [], cueAt, untenableAt };

  const space = spaceOf[src]!;
  const heights = roomHeights(plan, grid);
  const areas = new Float64Array(count);
  for (let i = 0; i < n; i++) if (spaceOf[i]! >= 0) areas[spaceOf[i]!] = areas[spaceOf[i]!]! + grid.metresPerCell * grid.metresPerCell;
  const layers = fillRooms({ areas, heights, doorways: doorwaysOf(grid), fireSpace: space });
  const headAt = new Float64Array(count).fill(Infinity);
  for (let s = 0; s < count; s++) {
    const L = layers[s]!;
    for (let k = 0; k < L.heightM.length; k++) {
      if (cueAt[s] === Infinity && L.heightM[k]! < heights[s]! - 0.05) cueAt[s] = activeAt + k;
      if (headAt[s] === Infinity && L.heightM[k]! < FIRE.headHeightM) headAt[s] = activeAt + k;
      if (untenableAt[s] === Infinity && (headAt[s]! < Infinity || L.tempC[k]! >= FIRE.untenableLayerC)) untenableAt[s] = activeAt + k;
    }
  }
  cueAt[space] = activeAt;

  const g = fastMarchingFlat(grid.walk, rows, cols, [src], 1, grid.metresPerCell, grid.links, undefined, { diag: grid.diag }); // speed 1 m/s: seconds are metres
  const jet = smokeFrontTable(heights[space]!);
  const flame = new Float32Array(jet.length);
  for (let k = 0; k < flame.length; k++) flame[k] = flameRadius(k * FIRE.stepS);
  for (let i = 0; i < n; i++) {
    dist[i] = g[i]!;
    const s = spaceOf[i]!;
    if (!Number.isFinite(g[i]!) || s < 0) continue;
    const kf = firstReaching(flame, Math.max(FIRE.firstFlameM, g[i]!)); // something smouldering can still be stepped away from
    if (kf >= 0) flameAt[i] = activeAt + kf * FIRE.stepS;
    const kj = firstReaching(jet, g[i]!);
    if (kj < 0) continue;
    ceilingAt[i] = Math.max(activeAt + kj * FIRE.stepS, cueAt[s]!);
    smokeAt[i] = Math.max(activeAt + kj * FIRE.stepS, headAt[s]!);
  }
  return { activeAt, x: o.x, y: o.y, space, spaceOf, dist, flameAt, ceilingAt, smokeAt, layers, cueAt, untenableAt };
}

const second = (f: FireHazard, t: number): number => Math.min(FIRE.maxSmokeTimeS, Math.max(0, Math.floor(t - f.activeAt)));

/** Share of an incapacitating dose per second for somebody standing in this cell now, from smoke and radiant heat. */
export function fireDoseRate(fires: readonly FireHazard[], cellIdx: number, t: number): number {
  let rate = 0;
  for (const f of fires) {
    if (t < f.activeAt) continue;
    const s = f.spaceOf[cellIdx]!;
    if (s < 0 || !f.layers[s]) continue;
    const L = f.layers[s]!;
    const k = second(f, t);
    if (f.smokeAt[cellIdx]! <= t) rate += L.dosePerS[k]!;
    let flux = L.fluxKWm2[k]!;
    if (s === f.space) flux += radiantFlux(heatRelease(t - f.activeAt), f.dist[cellIdx]!);
    if (flux >= FIRE.toleranceFlux) rate += radiantDose(flux);
  }
  return rate;
}

/** Walking speed (m/s) of somebody whose free speed is `v`, in whatever smoke is in this cell now. */
export function speedInSmoke(fires: readonly FireHazard[], cellIdx: number, t: number, v: number): number {
  let share = 1;
  for (const f of fires) {
    if (f.smokeAt[cellIdx]! > t) continue;
    const L = f.layers[f.spaceOf[cellIdx]!];
    if (L) share = Math.min(share, L.speedShare[second(f, t)]!);
  }
  return share >= 1 ? v : Math.max(Math.min(v, FIRE.darknessSpeedMS), v * share);
}

/** Earliest time somebody in this room can notice a fire (Infinity = never). */
export function cueTime(fires: readonly FireHazard[], space: number): number {
  let t = Infinity;
  if (space >= 0) for (const f of fires) t = Math.min(t, f.cueAt[space] ?? Infinity);
  return t;
}
