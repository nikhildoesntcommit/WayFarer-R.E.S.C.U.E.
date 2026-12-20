import { MAP } from '../../constants';
import { MinHeap } from '../fmm';
import type { IndiaGrid } from '../../types';
import type { LineCollection } from '../../map/data/loader';
import { assessRainfall, type RainAssessment } from './climate';
import { cellAreaKm2, cellIndexOf, hav, NEIGHBOURS8, sumPopulation } from './geo';
import { drainageOf, scsRunoffMm } from './hydrology';

/** Cells that a river polyline passes through. */
export function rasterizeRivers(grid: IndiaGrid, rivers: LineCollection): Uint8Array {
  const out = new Uint8Array(grid.rows * grid.cols);
  const step = grid.resDeg / 3;
  for (const f of rivers.features) {
    const pts = f.geometry.coordinates;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [x0, y0] = pts[k]!;
      const [x1, y1] = pts[k + 1]!;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / step));
      for (let s = 0; s <= n; s++) {
        const i = cellIndexOf(grid, y0 + ((y1 - y0) * s) / n, x0 + ((x1 - x0) * s) / n);
        if (i >= 0) out[i] = 1;
      }
    }
  }
  return out;
}

export type FloodResult =
  | {
      ok: true;
      floodedCellIndices: number[];
      totalPopulation: number;
      /** water level (m) the flood surface needs to reach each cell; Infinity if unreachable */
      requiredLevel: Float32Array;
      /** surface level at which the first seed cell is wet: the flood "starts" here */
      baseLevel: number;
      depthByCell: Float32Array;
      seedCells: number[];
    }
  | { ok: false; reason: string };

/** River cells near the origin, and the same river followed up- and downstream from them. */
export function riverSeeds(originLat: number, originLon: number, grid: IndiaGrid, riverCells: Uint8Array): number[] {
  // the specification's 2 km radius is smaller than one 0.05° (~5.5 km) cell, so it is widened to "the river passes
  // through a cell within 2 km + half a cell diagonal of the origin"
  const near = MAP.flood.originSearchKm + (grid.resDeg * 111.195 * Math.SQRT2) / 2;
  const n = grid.rows * grid.cols;
  const seeds: number[] = [];
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!riverCells[i] || !grid.landMask[i]) continue;
    if (hav(originLat, originLon, grid.lat[i]!, grid.lon[i]!) <= near) { seeds.push(i); seen[i] = 1; }
  }
  for (let q = 0; q < seeds.length; q++) {
    const i = seeds[q]!;
    const r = (i / grid.cols) | 0;
    const c = i - r * grid.cols;
    for (const [dr, dc] of NEIGHBOURS8) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= grid.rows || cc >= grid.cols) continue;
      const j = rr * grid.cols + cc;
      if (seen[j] || !riverCells[j] || !grid.landMask[j] || hav(originLat, originLon, grid.lat[j]!, grid.lon[j]!) > MAP.flood.alongRiverKm) continue;
      seen[j] = 1;
      seeds.push(j);
    }
  }
  return seeds;
}

/**
 * Flood with connectivity (spec §9.3), as a priority flood. The river stands `rise` metres above its banks; the water
 * surface falls evenly away from it, to nothing at `MAP.flood.reachKm`. What a cell needs is the rise that wets it
 * through a connected path from the river: the height of the ground above the river there, plus what the surface has
 * fallen by on the way. So the flooded set is {needed rise <= rise}, its edge follows the ground, and for a rising river
 * a cell is wet once the river has risen that far.
 *
 * Until 20 December 2026 the water spread a fixed ten cells from one spot on the river, and on flat land the flood was a
 * square with its sides along the grid.
 */
export function computeFloodAffected(
  originLat: number,
  originLon: number,
  waterLevelM: number,
  grid: IndiaGrid,
  riverCells: Uint8Array,
): FloodResult {
  const n = grid.rows * grid.cols;
  const seeds = riverSeeds(originLat, originLon, grid, riverCells);
  if (seeds.length === 0) return { ok: false, reason: 'No river passes near that point. Tap on or right beside a river.' };
  let base = Infinity;
  for (const s of seeds) base = Math.min(base, grid.elevationM[s]!);
  const rise = Math.max(0, waterLevelM - base);
  const loss = rise / MAP.flood.reachKm; // m of surface per km

  const need = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1); // the river cell the water came from
  const heap = new MinHeap();
  for (const s of seeds) { need[s] = 0; from[s] = s; heap.push(0, s); }
  /** the rise that puts the surface over the ground at cell j, for water from river cell s */
  const level = (j: number, s: number): number => Math.max(0, grid.elevationM[j]! - grid.elevationM[s]!) + loss * hav(grid.lat[s]!, grid.lon[s]!, grid.lat[j]!, grid.lon[j]!);
  const done = new Uint8Array(n);
  while (heap.size > 0) {
    const { key, val: i } = heap.pop();
    if (done[i] || key > need[i]!) continue;
    if (key > rise) break;
    done[i] = 1;
    const r = (i / grid.cols) | 0;
    const c = i - r * grid.cols;
    for (const [dr, dc] of NEIGHBOURS8) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= grid.rows || cc >= grid.cols) continue;
      const j = rr * grid.cols + cc;
      if (done[j] || !grid.landMask[j]) continue;
      const h = Math.max(key, level(j, from[i]!));
      if (h < need[j]!) {
        need[j] = h;
        from[j] = from[i]!;
        heap.push(h, j);
      }
    }
  }

  const flooded: number[] = [];
  const depth = new Float32Array(n);
  const req = new Float32Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) {
    if (!(need[i]! <= rise)) continue;
    flooded.push(i);
    req[i] = Math.min(waterLevelM, base + need[i]!);
    const s = from[i]!;
    depth[i] = Math.max(0, rise - (grid.elevationM[i]! - grid.elevationM[s]!) - loss * hav(grid.lat[s]!, grid.lon[s]!, grid.lat[i]!, grid.lon[i]!));
  }
  return { ok: true, floodedCellIndices: flooded, totalPopulation: sumPopulation(grid, flooded), requiredLevel: req, baseLevel: base, depthByCell: depth, seedCells: seeds };
}

// ---------------------------------------------------------------------------------------------------------------
// V2: rainfall-driven flood. Rain -> runoff (SCS Curve Number) -> peak discharge from the catchment (drainage area from
// Priority-Flood on the DEM) -> river stage rise above the banks (Leopold & Maddock hydraulic geometry) -> bathtub fill
// with connectivity -> a rising-limb hydrograph gives the time at which each cell goes under.
// ---------------------------------------------------------------------------------------------------------------


export interface RainFlood {
  ok: true;
  base: Extract<FloodResult, { ok: true }>;
  assessment: RainAssessment;
  stageRiseM: number;
  runoffMm: number;
  peakDischargeM3s: number;
  catchmentKm2: number;
  timeToPeakH: number;
  /** seconds after the rain starts at which the cell is under water; Infinity = never */
  arrivalByCell: Float32Array;
}

const STAGE_COEFF = 0.15; // m per (m³/s)^0.4: bankfull depth of Ganga-scale rivers ~10 m, of a 50 m³/s stream ~0.7 m
const CN_NORMAL = 80;
const CN_ARID = 88; // crusted, sparsely vegetated soils shed most of the rain
const AREA_CAP_KM2 = 20_000; // the rain falls on a footprint, not on the whole basin
const BANKFULL_FRACTION = 0.35; // bankfull ≈ the ~2-year event ≈ this share of an extreme daily rainfall

function peakDischarge(rainMm: number, cn: number, areaKm2: number): { q: number; runoff: number; tp: number } {
  const runoff = scsRunoffMm(rainMm, cn);
  const tp = 4 + 4 * Math.pow(areaKm2 / 100, 0.3); // h
  const q = (runoff * 1e-3 * areaKm2 * 1e6) / (2 * tp * 3600);
  return { q, runoff, tp };
}

export function computeRainFlood(
  originLat: number,
  originLon: number,
  rainMm: number,
  grid: IndiaGrid,
  riverCells: Uint8Array,
): RainFlood | { ok: false; reason: string } {
  const assessment = assessRainfall(originLat, originLon, rainMm);
  if (assessment.level === 'not_credible') return { ok: false, reason: assessment.note };

  // the river has to be on the map: a dry valley has no known channel, so how far its water would spread is a guess
  const n = grid.rows * grid.cols;
  const seeds = riverSeeds(originLat, originLon, grid, riverCells);
  if (seeds.length === 0) return { ok: false, reason: 'No river on the map passes near that point. Choose a point on a river.' };
  const drain = drainageOf(grid);

  let acc = 1;
  let baseElev = Infinity;
  for (const s of seeds) {
    baseElev = Math.min(baseElev, grid.elevationM[s]!);
    // the mapped river and the DEM's own drainage line rarely coincide on a 5 km grid: take the strongest drainage within 3 cells
    const r0 = (s / grid.cols) | 0;
    const c0 = s - r0 * grid.cols;
    for (let r = Math.max(0, r0 - 3); r <= Math.min(grid.rows - 1, r0 + 3); r++)
      for (let c = Math.max(0, c0 - 3); c <= Math.min(grid.cols - 1, c0 + 3); c++) {
        const j = r * grid.cols + c;
        if (grid.landMask[j]) acc = Math.max(acc, drain.accumulation[j]!);
      }
  }
  const catchmentKm2 = acc * cellAreaKm2(grid, originLat);
  const aEff = Math.max(30, Math.min(AREA_CAP_KM2, catchmentKm2));
  const cn = assessment.annualMm < 500 ? CN_ARID : CN_NORMAL;
  const ev = peakDischarge(rainMm, cn, aEff);
  const bf = peakDischarge(BANKFULL_FRACTION * assessment.extremeMm, cn, aEff);
  const stageRiseM = Math.max(0, STAGE_COEFF * (Math.pow(ev.q, 0.4) - Math.pow(bf.q, 0.4)));
  if (stageRiseM < 0.1) {
    return { ok: false, reason: `Rain of ${Math.round(rainMm)} mm in 24 h stays inside the river banks here: the river rises by only ${stageRiseM.toFixed(2)} m, not enough to flood. Increase the rainfall.` };
  }

  const base = computeFloodAffected(originLat, originLon, baseElev + stageRiseM, grid, riverCells);
  if (!base.ok) return base;
  const arrival = new Float32Array(n).fill(Infinity);
  const tpS = ev.tp * 3600;
  const onsetS = 0.5 * tpS; // the channel must fill to bankfull before any water spills onto the floodplain
  for (const i of base.floodedCellIndices) {
    const f = Math.min(1, Math.max(0, (base.requiredLevel[i]! - baseElev) / stageRiseM));
    arrival[i] = onsetS + ((2 * tpS) / Math.PI) * Math.asin(Math.sqrt(f)); // rising limb h(t) = Δh sin²(πt / 2Tp)
  }
  return { ok: true, base, assessment, stageRiseM, runoffMm: ev.runoff, peakDischargeM3s: ev.q, catchmentKm2, timeToPeakH: ev.tp, arrivalByCell: arrival };
}
