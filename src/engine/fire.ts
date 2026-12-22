/**
 * The fire and what it does to people: a two-zone model of every room the smoke can reach.
 *
 * The flames follow a t-squared design fire for as long as it has air. The plume above them fills a layer of hot smoke
 * under the ceiling (NISTIR 5516, the plume relation used for smoke management), and the layer of each room comes down as it
 * fills. Once it is below the head of a doorway the smoke runs through, into the next room or, by an open exit, out of the
 * building. As much air comes in below as smoke goes out above, and the fire burns no more than that lets it. Inside the layer people walk more slowly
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
  /** heat release, kW, second by second after ignition */
  hrrKW: Float32Array;
  /** per room: absolute time at which the fire can first be noticed there (flames in the same room, or smoke coming in) */
  cueAt: Float64Array;
  /** per room: absolute time at which conditions stop being tenable (smoke at head height, or a layer hot enough to burn) */
  untenableAt: Float64Array;
}

/** Heat release (kW) of the design fire `s` seconds after ignition, with all the air it wants. */
export function heatRelease(s: number): number {
  return s <= 0 ? 0 : Math.min(FIRE.peakKW, FIRE.alphaKWs2 * s * s);
}

/** Heat release (kW) of this fire at time `t`. */
export function heatNow(f: FireHazard, t: number): number {
  const s = Math.min(FIRE.maxSmokeTimeS, t - f.activeAt);
  if (s <= 0 || f.hrrKW.length === 0) return 0;
  const k = Math.min(f.hrrKW.length - 2, Math.floor(s));
  return f.hrrKW[k]! + (s - k) * (f.hrrKW[k + 1]! - f.hrrKW[k]!);
}

/** Flaming radius (m) of a fire of `q` kW, from the area that has to burn. */
export function flameRadius(q: number): number {
  return Math.sqrt(q / FIRE.hrrpuaKWm2 / Math.PI);
}

/** Radiant heat (kW/m²) at `d` metres from a fire of `q` kW: a point source in open air. */
export function radiantFlux(q: number, d: number): number {
  return (FIRE.radiativeFraction * q) / (4 * Math.PI * Math.max(0.1, d) * Math.max(0.1, d));
}

/** Distance (m) from a fire of `q` kW inside which nobody will walk: the flames themselves, or heat above FIRE.impassableFlux. */
export function heatRadius(q: number): number {
  return Math.max(FIRE.minClearanceM, flameRadius(q) + 0.1, Math.sqrt((FIRE.radiativeFraction * q) / (4 * Math.PI * FIRE.impassableFlux)));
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
export const SMOKE_SPEED = { clear: 1.236, perDensity: 1.738 } as const;
export function smokeSpeedShare(opticalDensity: number): number {
  return Math.min(1, Math.max(0, SMOKE_SPEED.clear - SMOKE_SPEED.perDensity * Math.min(0.55, opticalDensity)));
}

/** Share of an incapacitating dose of carbon monoxide per minute, at `ppm` parts per million (the first term of the dose below). */
export const coDosePerMin = (ppm: number): number => 2.764e-5 * dpow(Math.max(1e-9, ppm), 1.036);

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

/** An opening smoke can run through. `b` is -1 when it leads out of the building; it is open from `fromS` to `untilS` after ignition. */
export interface Doorway { a: number; b: number; widthM: number; headM?: number; fromS?: number; untilS?: number }
export interface FillInput {
  areas: ArrayLike<number>;
  heights: ArrayLike<number>;
  doorways: Doorway[];
  fireSpace: number;
  /** heat release wanted, kW, `s` seconds after ignition (default: the design fire) */
  wanted?: (s: number) => number;
  /** share of the heat release that stays in the smoke (default: what radiation and the walls leave over) */
  toLayer?: number;
}

const AMBIENT_K = 293;
const CP = 1.0; // kJ/(kg K)
const GAS = 353; // kg K / m³: density of air times its absolute temperature at one atmosphere
const AIR = GAS / AMBIENT_K; // kg/m³
const VENT = FIRE.flowCoefficient * AIR * Math.sqrt(2 * 9.81);

/** How hard smoke at `T` kelvin pushes through an opening, against air at room temperature. */
const push = (T: number): number => { const x = AMBIENT_K / Math.max(AMBIENT_K, T); return Math.sqrt(x * (1 - x)); };

/**
 * Smoke (kg/s) leaving a room by a doorway into clear air: Bernoulli's equation over the height of the opening, as in CFAST
 * (NIST SP 1026, section 3.4.3). Smoke goes out above the neutral plane and the same mass of air comes in below it, and
 * that is what settles where the plane is.
 */
export function doorwayFlow(widthM: number, layerM: number, T: number, head: number = FIRE.doorHeadM): number {
  const z = Math.max(0, layerM);
  if (z >= head || T <= AMBIENT_K) return 0;
  const x = AMBIENT_K / T;
  let lo = z;
  let hi: number = head;
  for (let k = 0; k < 20; k++) {
    const n = (lo + hi) / 2;
    const out = (2 / 3) * Math.sqrt(x) * (head - n) * Math.sqrt(head - n);
    const into = Math.sqrt(n - z) * ((2 / 3) * (n - z) + z);
    if (out > into) lo = n;
    else hi = n;
  }
  const over = head - (lo + hi) / 2;
  return VENT * push(T) * widthM * (2 / 3) * over * Math.sqrt(over);
}

/**
 * The smoke layers of connected rooms, filled by one fire. Each room holds a mass of smoke and the heat in it; together they
 * give the layer's temperature and volume, and the volume over the floor area gives its depth. The fire has the air in its
 * room, down to the oxygen level at which flames go out, and the air that comes in as the smoke leaves.
 */
export function fillRooms({ areas, heights, doorways, fireSpace, wanted = heatRelease, toLayer = (1 - FIRE.radiativeFraction) * (1 - FIRE.wallLoss) }: FillInput): { layers: RoomLayer[]; hrrKW: Float32Array } {
  const S = areas.length;
  const secs = FIRE.maxSmokeTimeS + 1;
  const out: RoomLayer[] = Array.from({ length: S }, () => ({
    heightM: new Float32Array(secs), tempC: new Float32Array(secs).fill(AMBIENT_K - 273), speedShare: new Float32Array(secs).fill(1),
    dosePerS: new Float32Array(secs), fluxKWm2: new Float32Array(secs),
  }));
  const hrrKW = new Float32Array(secs);
  const mass = new Float64Array(S);
  const heat = new Float64Array(S); // kJ above ambient
  const fuel = new Float64Array(S); // kg of burnt fuel whose products are in the layer
  const z = Float64Array.from(heights);
  const kelvin = (s: number): number => (mass[s]! > 1e-9 ? AMBIENT_K + heat[s]! / (mass[s]! * CP) : AMBIENT_K);
  const per = Math.max(1, Math.round(1 / FIRE.stepS));
  const dt = 1 / per;
  // the heat (kJ) that the air standing in the room can still feed
  const fullAir = fireSpace >= 0 ? areas[fireSpace]! * heights[fireSpace]! * AIR * FIRE.airHeatKJkg * FIRE.usableAirShare : 0;
  let air = fullAir;
  let fresh = 0; // kW fed by the air coming in
  const note = (k: number): void => {
    for (let s = 0; s < S; s++) {
      const L = out[s]!;
      L.heightM[k] = z[s]!;
      if (mass[s]! < 1e-6) continue;
      const T = kelvin(s);
      const volume = Math.max(1e-3, Math.min((mass[s]! * T) / GAS, areas[s]! * heights[s]!));
      const perM3 = fuel[s]! / volume; // kg of burnt fuel per m³ of smoke
      const coPpm = ((perM3 * FIRE.coYield * 1000) / 28) * 24.45 * 1000 * (T / 298); // g/m³ -> mol/m³ -> volume share
      const c = T - 273;
      L.tempC[k] = c;
      L.speedShare[k] = smokeSpeedShare((FIRE.extinctionM2kg * FIRE.sootYield * perM3) / 2.303);
      L.dosePerS[k] = (coDosePerMin(coPpm) + dpow(Math.max(1, c), 3.4) / 5e7) / 60;
      L.fluxKWm2[k] = 5.67e-11 * (T * T * T * T - AMBIENT_K ** 4);
    }
  };
  note(0);
  for (let k = 1; k < secs; k++) {
    for (let q = 0; q < per; q++) {
      const t = k - 1 + (q + 0.5) * dt;
      const Q = Math.min(wanted(t), air / dt + fresh);
      hrrKW[k] = Q;
      if (fireSpace >= 0) {
        mass[fireSpace] = mass[fireSpace]! + plumeFlow(Q, z[fireSpace]!) * dt;
        heat[fireSpace] = heat[fireSpace]! + toLayer * Q * dt;
        fuel[fireSpace] = fuel[fireSpace]! + (Q / FIRE.heatOfCombustionKJkg) * dt;
      }
      // through doorways: out of the room whose smoke pushes harder, less what the smoke on the other side pushes back
      let left = 0;
      for (const d of doorways) {
        if (t < (d.fromS ?? 0) || t >= (d.untilS ?? Infinity)) continue;
        const head = d.headM ?? FIRE.doorHeadM;
        const power = (s: number): number => { const h = s < 0 ? 0 : head - z[s]!; return h <= 0 ? 0 : h * Math.sqrt(h) * push(kelvin(s)); };
        const pa = power(d.a);
        const pb = power(d.b);
        const [s, n, from, back] = pa >= pb ? [d.a, d.b, pa, pb] : [d.b, d.a, pb, pa];
        if (from <= 0) continue;
        const flow = Math.min(mass[s]! * 0.2, doorwayFlow(d.widthM, z[s]!, kelvin(s), head) * (1 - back / from) * dt);
        if (flow <= 0) continue;
        if (s === fireSpace) left += flow / dt;
        const share = flow / mass[s]!;
        for (const v of [mass, heat, fuel]) { const moved = v[s]! * share; v[s] = v[s]! - moved; if (n >= 0) v[n] = v[n]! + moved; }
      }
      air = Math.min(fullAir, Math.max(0, air + (fresh - Q) * dt));
      fresh = left * FIRE.airHeatKJkg;
      for (let s = 0; s < S; s++) {
        const volume = (mass[s]! * AMBIENT_K + heat[s]! / CP) / GAS;
        z[s] = Math.max(FIRE.lowestLayerM, heights[s]! - volume / areas[s]!);
      }
    }
    note(k);
  }
  return { layers: out, hrrKW };
}

/**
 * Every door as an opening for smoke. A door inside stands open; one that closes by itself lets through only what slips past
 * the people using it. An exit is open from the alarm, when people start to stream out of it. A door that is blocked or
 * locked is shut from then on.
 */
export function doorwaysOf(plan: Pick<Plan, 'doors' | 'alarmTimeSeconds'>, grid: Grid, activeAt = 0, shutAt: ReadonlyMap<string, number> = new Map()): Doorway[] {
  const selfClosing = new Set(plan.doors.filter((d) => d.selfClosing).map((d) => d.id));
  const { spaceOf } = spacesOf(grid);
  const at = (x: number, y: number): number => {
    const c = cellOfPoint(grid, x, y);
    return c ? spaceOf[c.row * grid.cols + c.col]! : -1;
  };
  const out: Doorway[] = [];
  for (const d of grid.doorLines) {
    const mx = (d.ax + d.bx) / 2;
    const my = (d.ay + d.by) / 2;
    const side = (dir: 1 | -1): number => {
      for (let r = 0.2; r <= 1; r += 0.1) { const s = at(mx + dir * d.nx * r, my + dir * d.ny * r); if (s >= 0) return s; }
      return -1;
    };
    const a = side(1);
    const b = side(-1);
    const shut = shutAt.get(d.id);
    const more = { widthM: d.widthM * (selfClosing.has(d.id) ? FIRE.selfClosingShare : 1), ...(shut !== undefined ? { untilS: shut - activeAt } : {}) };
    if (d.isExit) { if (b >= 0 || a >= 0) out.push({ a: b >= 0 ? b : a, b: -1, fromS: plan.alarmTimeSeconds - activeAt, ...more }); }
    else if (a >= 0 && b >= 0 && a !== b) out.push({ a, b, ...more });
  }
  return out;
}

/** One fire in one building: where it burns, how the smoke of each room comes down, and when each room stops being survivable. */
export function buildFire(plan: Plan, grid: Grid, activeAt: number, o: WorldPoint, shutAt: ReadonlyMap<string, number> = new Map()): FireHazard {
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
  if (src < 0) return { activeAt, x: o.x, y: o.y, space: -1, spaceOf, dist, flameAt, ceilingAt, smokeAt, layers: [], hrrKW: new Float32Array(0), cueAt, untenableAt };

  const space = spaceOf[src]!;
  const heights = roomHeights(plan, grid);
  const areas = new Float64Array(count);
  for (let i = 0; i < n; i++) if (spaceOf[i]! >= 0) areas[spaceOf[i]!] = areas[spaceOf[i]!]! + grid.metresPerCell * grid.metresPerCell;
  const { layers, hrrKW } = fillRooms({ areas, heights, doorways: doorwaysOf(plan, grid, activeAt, shutAt), fireSpace: space });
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
  for (let k = 1; k < flame.length; k++) flame[k] = Math.max(flame[k - 1]!, flameRadius(hrrKW[Math.min(FIRE.maxSmokeTimeS, Math.round(k * FIRE.stepS))]!));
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
  return { activeAt, x: o.x, y: o.y, space, spaceOf, dist, flameAt, ceilingAt, smokeAt, layers, hrrKW, cueAt, untenableAt };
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
    if (s === f.space) flux += radiantFlux(heatNow(f, t), f.dist[cellIdx]!);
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
