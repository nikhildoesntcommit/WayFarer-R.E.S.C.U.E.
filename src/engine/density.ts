/**
 * Crowd density measured the way pedestrian experiments are evaluated (ENG-08), and the crowd-danger indicators that
 * are built on it (ENG-09).
 *
 * Density. Each person owns the floor that is nearer to them than to anybody else (their Voronoi cell), cut off at the
 * walls and at a fixed distance, and the density there is one person divided by the area of that cell (Steffen &
 * Seyfried 2010). Unlike "people within one metre", this does not under-read beside a wall and does not saturate in a
 * queue. The reference still has to be checked against the source before it is cited in the app.
 *
 * One person's cell is not a crowd, though. Two people who happen to stand shoulder to shoulder in an open room own
 * very little floor each, and their cells alone read 6 or 7 per m², more than can stand on a square metre. So the
 * density at a person is taken over them and the people within `averageRadiusM` together: that many people, divided by
 * the floor they own between them. (Until 20 December 2026 the single cell was reported, and an ordinary classroom
 * showed a density above the limit the app itself gives for what fits.)
 *
 * Danger. Density alone does not make a crowd dangerous; what injures people is being squeezed and thrown about. The
 * indicator used in the analysis of crowd disasters is "crowd pressure": local density times the local variance of
 * velocity (Helbing, Johansson & Al-Abideen 2007). It is recorded with two simpler ones: time spent above a crush
 * density, and time spent where a sizeable share of one's neighbours are walking the opposite way.
 *
 * Everything here is sampled once a second, not every time step: it describes the crowd, it does not move it.
 */
import { CROWD, WEIDMANN } from '../constants';
import { dcos, dsin, D_PI } from '../utils/dmath';
import { buildSolidIndex, type SolidIndex } from './geometry';
import type { Grid } from './grid';

const SIDES = 16;
const MAXV = 96; // a clipped polygon gains at most one vertex per cut; cuts stop well before this
// a regular polygon with the same area as the cut-off circle
const POLY_R = CROWD.cutoffM * Math.sqrt((2 * D_PI) / (SIDES * dsin((2 * D_PI) / SIDES)));
const UNIT_X = Float64Array.from({ length: SIDES }, (_, k) => dcos((2 * D_PI * k) / SIDES));
const UNIT_Y = Float64Array.from({ length: SIDES }, (_, k) => dsin((2 * D_PI * k) / SIDES));

/** Index into the level-of-service bands (CROWD.losUpper) of a density. 0 = A (free) ... 5 = F. */
export function levelOfService(density: number): number {
  const up = CROWD.losUpper;
  for (let k = 0; k < up.length; k++) if (density < up[k]!) return k;
  return up.length;
}

/** What one run accumulates. Per-cell arrays are row-major over the routing grid. */
export interface DensityRecord {
  /** highest density seen at each cell (persons/m²) */
  peak: Float32Array;
  /** sum over samples of the density at each cell, and the seconds the cell lay inside somebody's Voronoi cell */
  sum: Float32Array;
  occupiedS: Float32Array;
  /** seconds at level of service E or worse, and seconds above the crush density */
  congestedS: Float32Array;
  crushS: Float32Array;
  /** highest crowd pressure seen at each cell (1/s²) and seconds above the warning level */
  pressurePeak: Float32Array;
  pressureS: Float32Array;
  /** seconds in which people here were in counter-flow */
  shearS: Float32Array;
  /** person-seconds spent at each level of service, A to F */
  losPersonS: Float64Array;
  /** per person: seconds spent above the crush density */
  personCrushS: Float32Array;
  peakDensity: number;
  peakCell: number;
  samples: number;
}

export function newDensityRecord(cells: number, people: number): DensityRecord {
  return {
    peak: new Float32Array(cells), sum: new Float32Array(cells), occupiedS: new Float32Array(cells), congestedS: new Float32Array(cells),
    crushS: new Float32Array(cells), pressurePeak: new Float32Array(cells), pressureS: new Float32Array(cells), shearS: new Float32Array(cells),
    losPersonS: new Float64Array(CROWD.losUpper.length + 1), personCrushS: new Float32Array(people), peakDensity: 0, peakCell: 0, samples: 0,
  };
}

export interface DensitySampler {
  /**
   * Measure the crowd as it stands. `present[i]` is 1 for everyone who is in the building (waiting or walking);
   * positions and velocities are the run's own arrays. `dtS` is how much time this sample stands for.
   */
  sample: (present: Uint8Array, x: Float64Array, y: Float64Array, vx: Float32Array, vy: Float32Array, dtS: number, rec: DensityRecord) => void;
  /** Area (m²) of each person's Voronoi cell at the last sample (0 for people who were not present). */
  area: Float32Array;
}

/**
 * Build a sampler for one grid. Scratch memory is allocated once and reused for every sample of every run on this
 * thread, so sampling allocates nothing.
 */
export function createDensitySampler(grid: Grid, people: number): DensitySampler {
  const { rows, cols, originX, originY } = grid;
  const m = grid.metresPerCell;
  const R = CROWD.cutoffM;
  // what bounds a person's floor: every solid edge, and the line of every final exit (outside the building is not floor)
  const exitLines = grid.doorLines.filter((d) => d.isExit);
  const bounds = new Float64Array(grid.solid.edges.length + 4 * exitLines.length);
  bounds.set(grid.solid.edges);
  // (the line is taken a body's depth outside the door, so that somebody standing in the doorway still has floor ahead)
  const out = CROWD.exitDepthM;
  exitLines.forEach((d, k) => bounds.set([d.ax + d.nx * out, d.ay + d.ny * out, d.bx + d.nx * out, d.by + d.ny * out], grid.solid.edges.length + 4 * k));
  const walls: SolidIndex = buildSolidIndex(bounds, originX, originY, originX + cols * m, originY + rows * m, R + 0.05, 1.0);
  const E = walls.edges;
  // spatial hash with buckets as wide as the reach of a Voronoi neighbour (2 R)
  const B = 2 * R;
  const nbx = Math.ceil((cols * m) / B) + 2;
  const nby = Math.ceil((rows * m) / B) + 2;
  const head = new Int32Array(nbx * nby);
  const next = new Int32Array(people);
  const area = new Float32Array(people);
  const dens = new Float32Array(people);
  // the polygons of one sample, kept between the first pass and the second
  const grow = (a: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> => { const b = new Float64Array(2 * a.length + MAXV); b.set(a); return b; };
  let polyX = new Float64Array(8 * people + MAXV);
  let polyY = new Float64Array(8 * people + MAXV);
  const polyAt = new Int32Array(people);
  const polyN = new Int32Array(people);
  // a cell is credited with pressure or counter-flow time once per sample, however many people stand in it
  const pressureStamp = new Int32Array(rows * cols).fill(-1);
  const shearStamp = new Int32Array(rows * cols).fill(-1);
  let sampleNo = 0;
  let px = new Float64Array(MAXV);
  let py = new Float64Array(MAXV);
  let qx = new Float64Array(MAXV);
  let qy = new Float64Array(MAXV);
  let nv = 0;

  /** Keep the part of the polygon where (p - a) . n <= 0. */
  const clip = (ax: number, ay: number, nx: number, ny: number): void => {
    let out = 0;
    let sx = px[nv - 1]!;
    let sy = py[nv - 1]!;
    let sd = (sx - ax) * nx + (sy - ay) * ny;
    for (let k = 0; k < nv; k++) {
      const ex = px[k]!;
      const ey = py[k]!;
      const ed = (ex - ax) * nx + (ey - ay) * ny;
      if (sd <= 0 !== ed <= 0) {
        const t = sd / (sd - ed);
        if (out < MAXV) { qx[out] = sx + t * (ex - sx); qy[out] = sy + t * (ey - sy); out++; }
      }
      if (ed <= 0 && out < MAXV) { qx[out] = ex; qy[out] = ey; out++; }
      sx = ex; sy = ey; sd = ed;
    }
    const tx = px; px = qx; qx = tx;
    const ty = py; py = qy; qy = ty;
    nv = out;
  };

  const bucket = (v: number, o: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor((v - o) / B) + 1));

  const sample: DensitySampler['sample'] = (present, x, y, vx, vy, dtS, rec) => {
    const N = present.length;
    head.fill(-1);
    for (let i = 0; i < N; i++) {
      area[i] = 0;
      dens[i] = 0;
      if (!present[i]) continue;
      const b = bucket(y[i]!, originY, nby) * nbx + bucket(x[i]!, originX, nbx);
      next[i] = head[b]!;
      head[b] = i;
    }
    // ---- pass 1: every present person's Voronoi cell and its area ----
    let n0 = 0;
    for (let i = 0; i < N; i++) {
      if (!present[i]) continue;
      const xi = x[i]!;
      const yi = y[i]!;
      nv = SIDES;
      for (let k = 0; k < SIDES; k++) { px[k] = xi + POLY_R * UNIT_X[k]!; py[k] = yi + POLY_R * UNIT_Y[k]!; }
      const bx = bucket(xi, originX, nbx);
      const by = bucket(yi, originY, nby);
      for (let oy = -1; oy <= 1 && nv >= 3; oy++)
        for (let ox = -1; ox <= 1 && nv >= 3; ox++) {
          const xx = bx + ox;
          const yy = by + oy;
          if (xx < 0 || yy < 0 || xx >= nbx || yy >= nby) continue;
          for (let j = head[yy * nbx + xx]!; j >= 0 && nv >= 3; j = next[j]!) {
            if (j === i) continue;
            const dx = x[j]! - xi;
            const dy = y[j]! - yi;
            const d2 = dx * dx + dy * dy;
            if (d2 >= 4 * POLY_R * POLY_R) continue;
            if (d2 < 1e-12) {
              // two people on the same spot (possible only at the first instant): share the floor by an arbitrary but fixed line
              if (j < i) clip(xi, yi, 1, 0); else clip(xi, yi, -1, 0);
              continue;
            }
            clip(xi + dx / 2, yi + dy / 2, dx, dy);
          }
        }
      // walls: nobody owns floor on the far side of a wall face
      const wb = Math.floor((yi - walls.by0) / walls.bsize) * walls.bcols + Math.floor((xi - walls.bx0) / walls.bsize);
      if (wb >= 0 && wb < walls.bcols * walls.brows) {
        for (let k = walls.start[wb]!; k < walls.start[wb + 1]! && nv >= 3; k++) {
          const e = 4 * walls.items[k]!;
          const x0 = E[e]!;
          const y0 = E[e + 1]!;
          const sx = E[e + 2]! - x0;
          const sy = E[e + 3]! - y0;
          const l2 = sx * sx + sy * sy;
          const t = l2 > 0 ? ((xi - x0) * sx + (yi - y0) * sy) / l2 : -1;
          // Only a wall face the person stands in front of cuts their floor along its line. Past the end of a face
          // (a wall end, a door jamb) the floor round the corner is theirs too; the neighbouring face, if they are in
          // front of that one, makes its own cut.
          if (t < 0 || t > 1) continue;
          const wx = x0 + t * sx - xi;
          const wy = y0 + t * sy - yi;
          const dw2 = wx * wx + wy * wy;
          if (dw2 >= POLY_R * POLY_R || dw2 < 1e-10) continue;
          clip(xi + wx, yi + wy, wx, wy);
        }
      }
      if (nv < 3) continue;
      let a2 = 0;
      for (let k = 0, p = nv - 1; k < nv; p = k++) a2 += px[p]! * py[k]! - px[k]! * py[p]!;
      const A = Math.abs(a2) / 2;
      if (!(A > 1e-6)) continue;
      area[i] = A;
      if (n0 + nv > polyX.length) { polyX = grow(polyX); polyY = grow(polyY); }
      polyAt[i] = n0; polyN[i] = a2 >= 0 ? nv : -nv;
      for (let k = 0; k < nv; k++) { polyX[n0 + k] = px[k]!; polyY[n0 + k] = py[k]!; }
      n0 += nv;
    }
    // ---- pass 2: the density at each person, over them and the people right beside them, laid on the grid ----
    const A2 = CROWD.averageRadiusM * CROWD.averageRadiusM;
    for (let i = 0; i < N; i++) {
      if (!(area[i]! > 0)) continue;
      const xi = x[i]!;
      const yi = y[i]!;
      let people = 0;
      let floor = 0;
      const bx = bucket(xi, originX, nbx);
      const by = bucket(yi, originY, nby);
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const xx = bx + ox;
          const yy = by + oy;
          if (xx < 0 || yy < 0 || xx >= nbx || yy >= nby) continue;
          for (let j = head[yy * nbx + xx]!; j >= 0; j = next[j]!) {
            const dx = x[j]! - xi;
            const dy = y[j]! - yi;
            if (dx * dx + dy * dy > A2 || !(area[j]! > 0)) continue;
            people++;
            floor += area[j]!;
          }
        }
      // never above the density at which the speed relation says nobody can move: the model's people are points with a
      // spacing rule, and in a hard push they can end up closer together than bodies could
      const rho = Math.min(WEIDMANN.rhoMax, people / floor);
      dens[i] = rho;
      rec.losPersonS[levelOfService(rho)] = rec.losPersonS[levelOfService(rho)]! + dtS;
      if (rho >= CROWD.crushDensity) rec.personCrushS[i] = rec.personCrushS[i]! + dtS;
      const at = polyAt[i]!;
      const orient = polyN[i]! > 0 ? 1 : -1;
      const sides = Math.abs(polyN[i]!);
      // footprint: every grid cell whose centre lies in the Voronoi cell has this density now
      let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
      for (let k = 0; k < sides; k++) {
        if (polyX[at + k]! < minX) minX = polyX[at + k]!;
        if (polyX[at + k]! > maxX) maxX = polyX[at + k]!;
        if (polyY[at + k]! < minY) minY = polyY[at + k]!;
        if (polyY[at + k]! > maxY) maxY = polyY[at + k]!;
      }
      const c0 = Math.max(0, Math.ceil((minX - originX) / m - 0.5));
      const c1 = Math.min(cols - 1, Math.floor((maxX - originX) / m - 0.5));
      const r0 = Math.max(0, Math.ceil((minY - originY) / m - 0.5));
      const r1 = Math.min(rows - 1, Math.floor((maxY - originY) / m - 0.5));
      for (let r = r0; r <= r1; r++) {
        const cy = originY + (r + 0.5) * m;
        for (let c = c0; c <= c1; c++) {
          const cx = originX + (c + 0.5) * m;
          let inside = true;
          for (let k = 0, p = sides - 1; k < sides; p = k++) {
            if (((polyX[at + k]! - polyX[at + p]!) * (cy - polyY[at + p]!) - (polyY[at + k]! - polyY[at + p]!) * (cx - polyX[at + p]!)) * orient < 0) { inside = false; break; }
          }
          if (!inside) continue;
          const ci = r * cols + c;
          if (rho > rec.peak[ci]!) rec.peak[ci] = rho;
          rec.sum[ci] = rec.sum[ci]! + rho * dtS;
          rec.occupiedS[ci] = rec.occupiedS[ci]! + dtS;
          if (rho >= CROWD.losUpper[3]!) rec.congestedS[ci] = rec.congestedS[ci]! + dtS;
          if (rho >= CROWD.crushDensity) rec.crushS[ci] = rec.crushS[ci]! + dtS;
          if (rho > rec.peakDensity) { rec.peakDensity = rho; rec.peakCell = ci; }
        }
      }
    }
    // ---- pass 3: crowd pressure and counter-flow, for people in a crowd ----
    const R2 = CROWD.pressureRadiusM * CROWD.pressureRadiusM;
    for (let i = 0; i < N; i++) {
      if (!present[i] || dens[i]! < CROWD.dangerMinDensity) continue;
      const xi = x[i]!;
      const yi = y[i]!;
      const vix = vx[i]!;
      const viy = vy[i]!;
      const vi = Math.sqrt(vix * vix + viy * viy);
      let n = 0;
      let sx = 0;
      let sy = 0;
      let s2 = 0;
      let moving = 0;
      let against = 0;
      const bx = bucket(xi, originX, nbx);
      const by = bucket(yi, originY, nby);
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const xx = bx + ox;
          const yy = by + oy;
          if (xx < 0 || yy < 0 || xx >= nbx || yy >= nby) continue;
          for (let j = head[yy * nbx + xx]!; j >= 0; j = next[j]!) {
            const dx = x[j]! - xi;
            const dy = y[j]! - yi;
            if (dx * dx + dy * dy > R2) continue;
            const ux = vx[j]!;
            const uy = vy[j]!;
            n++;
            sx += ux;
            sy += uy;
            s2 += ux * ux + uy * uy;
            if (j !== i) {
              const uj = Math.sqrt(ux * ux + uy * uy);
              if (vi > CROWD.shearMinSpeed && uj > CROWD.shearMinSpeed) {
                moving++;
                if (ux * vix + uy * viy < -0.5 * vi * uj) against++;
              }
            }
          }
        }
      const col = Math.floor((xi - originX) / m);
      const row = Math.floor((yi - originY) / m);
      if (col < 0 || row < 0 || col >= cols || row >= rows) continue;
      const ci = row * cols + col;
      if (n >= 3) {
        const mx = sx / n;
        const my = sy / n;
        const variance = Math.max(0, s2 / n - (mx * mx + my * my));
        const pressure = dens[i]! * variance;
        if (pressure > rec.pressurePeak[ci]!) rec.pressurePeak[ci] = pressure;
        if (pressure >= CROWD.pressureWarning && pressureStamp[ci] !== sampleNo) { pressureStamp[ci] = sampleNo; rec.pressureS[ci] = rec.pressureS[ci]! + dtS; }
      }
      if (moving >= 3 && against >= CROWD.shearShare * moving && shearStamp[ci] !== sampleNo) { shearStamp[ci] = sampleNo; rec.shearS[ci] = rec.shearS[ci]! + dtS; }
    }
    sampleNo++;
    rec.samples++;
  };
  return { sample, area };
}
