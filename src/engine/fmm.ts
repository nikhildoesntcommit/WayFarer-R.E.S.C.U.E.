import type { Cell } from '../types';

/** Binary min-heap keyed by travel time, with lazy deletion (stale entries are skipped by the caller). */
export class MinHeap {
  // typed storage that doubles when full: this heap is the busiest object in the routing solver
  private keys = new Float64Array(1024);
  private vals = new Int32Array(1024);
  private n = 0;
  /** Key and value of the entry the last `take()` removed. */
  key = 0;
  val = 0;
  get size(): number {
    return this.n;
  }
  push(key: number, val: number): void {
    if (this.n === this.keys.length) {
      const k2 = new Float64Array(this.n * 2);
      const v2 = new Int32Array(this.n * 2);
      k2.set(this.keys);
      v2.set(this.vals);
      this.keys = k2;
      this.vals = v2;
    }
    const k = this.keys;
    const v = this.vals;
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  /** Removes and returns the smallest entry. Caller must check size > 0. */
  pop(): { key: number; val: number } {
    this.take();
    return { key: this.key, val: this.val };
  }
  /** Removes the smallest entry and leaves it in `key` and `val` (no object is created: this runs once per cell of every field). */
  take(): void {
    const k = this.keys;
    const v = this.vals;
    this.key = k[0]!;
    this.val = v[0]!;
    const n = --this.n;
    if (n > 0) {
      const lastKey = k[n]!;
      const lastVal = v[n]!;
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1]! < k[c]!) c++;
        if (k[c]! >= lastKey) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lastKey;
      v[i] = lastVal;
    }
  }
}

const TRIAL = 1;
const KNOWN = 2;
/** Second-order differences are used where two successive upwind differences agree to within this fraction (see `solve`). */
const SMOOTH = 0.1;

export interface MarchOptions {
  /**
   * 'first': the first-order, four-neighbour scheme of version 4 (kept as the reference the newer scheme is measured against).
   * 'multi2' (default): second-order differences on two stencils, the grid axes and the diagonals (Hassouna & Farag 2007,
   * "multistencils fast marching"). It removes most of the over-estimate of path length along directions that are not
   * grid axes; the measured errors are in VALIDATION.md (ENG-05).
   */
  scheme?: 'first' | 'multi1' | 'multi2';
  /**
   * Blocked diagonal moves from the exact geometry (Grid.diag: bit 1 = north-east, bit 2 = north-west). When given, a
   * diagonal step is open if its bit is clear and at least one of the two ways round the shared corner is open. Without
   * it, both ways round have to be open (the safe rule for a grid that only knows blocked cells).
   */
  diag?: Uint8Array;
}

/**
 * Fast Marching Method on a regular grid (flat, row-major arrays).
 * Solves |∇T| = 1/speed from the source cells; T = 0 on the sources, Infinity where unreachable.
 *
 * Per axis the upwind value is the smaller KNOWN neighbour (Sethian 1996), never a pair of opposite neighbours.
 * A link that a wall passes through is closed to the wave; a diagonal neighbour counts only when both ways round the
 * shared corner are open, so the wave cannot leak through the gap between two walls that touch at a corner.
 */
export function fastMarchingFlat(
  walk: Uint8Array,
  rows: number,
  cols: number,
  sources: number[],
  speed: number | Float32Array | Float64Array,
  h: number,
  /** Optional blocked links between neighbouring cells (bit 1: to the east neighbour, bit 2: to the north neighbour). */
  links?: Uint8Array,
  /** Optional starting value per source (seconds), for sources that are not exactly on the target. */
  seedT?: ArrayLike<number>,
  opts: MarchOptions = {},
): Float32Array {
  const n = rows * cols;
  const T = new Float32Array(n).fill(Infinity);
  const state = new Uint8Array(n);
  // An indexed heap of the cells on the front (each cell is in it at most once; a better value moves it up in place).
  const hCell = new Int32Array(n);
  const hPos = new Int32Array(n).fill(-1);
  let hN = 0;
  const hUp = (start: number, cell: number, key: number): void => {
    let i = start;
    while (i > 0) {
      const p = (i - 1) >> 1;
      const pc = hCell[p]!;
      if (T[pc]! <= key) break;
      hCell[i] = pc;
      hPos[pc] = i;
      i = p;
    }
    hCell[i] = cell;
    hPos[cell] = i;
  };
  /** Put a cell on the front, or move it up after its value (already stored in T) got smaller. */
  const hPush = (cell: number): void => {
    const at = hPos[cell]!;
    hUp(at >= 0 ? at : hN++, cell, T[cell]!);
  };
  /** Remove and return the front cell with the smallest value. */
  const hTake = (): number => {
    const top = hCell[0]!;
    hPos[top] = -1;
    const last = hCell[--hN]!;
    if (hN > 0) {
      const key = T[last]!;
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= hN) break;
        if (c + 1 < hN && T[hCell[c + 1]!]! < T[hCell[c]!]!) c++;
        const cc = hCell[c]!;
        if (T[cc]! >= key) break;
        hCell[i] = cc;
        hPos[cc] = i;
        i = c;
      }
      hCell[i] = last;
      hPos[last] = i;
    }
    return top;
  };
  const uniform = typeof speed === 'number';
  const speedArr = uniform ? null : (speed as Float32Array | Float64Array);
  const speedNum = uniform ? (speed as number) : 0;
  const first = opts.scheme === 'first';
  const second = !first && opts.scheme !== 'multi1';
  const hd = h * Math.SQRT2;

  // ---- which moves are open from each cell (a wall may pass between two neighbouring cell centres) ----
  // bits: 1 E, 2 W, 4 N, 8 S, 16 NE, 32 NW, 64 SE, 128 SW. A diagonal move is open when the far cell is floor and both
  // L-shaped ways to it are open.
  const moves = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!walk[i]) continue;
    const r = (i / cols) | 0;
    const c = i - r * cols;
    let mk = 0;
    if (c < cols - 1 && walk[i + 1] && !(links !== undefined && (links[i]! & 1) !== 0)) mk |= 1;
    if (c > 0 && walk[i - 1] && !(links !== undefined && (links[i - 1]! & 1) !== 0)) mk |= 2;
    if (r < rows - 1 && walk[i + cols] && !(links !== undefined && (links[i]! & 2) !== 0)) mk |= 4;
    if (r > 0 && walk[i - cols] && !(links !== undefined && (links[i - cols]! & 2) !== 0)) mk |= 8;
    moves[i] = mk;
  }
  if (!first) {
    const dg = opts.diag;
    for (let i = 0; i < n; i++) {
      const mk = moves[i]!;
      if (!mk) continue;
      let d = 0;
      if (dg) {
        // exact geometry: the diagonal's own bit, plus one way round the corner (so a hand-made grid cannot leak)
        const r = (i / cols) | 0;
        const c = i - r * cols;
        const up = r < rows - 1;
        const down = r > 0;
        if (up && c < cols - 1 && !(dg[i]! & 1) && walk[i + cols + 1] && (((mk & 1) && (moves[i + 1]! & 4)) || ((mk & 4) && (moves[i + cols]! & 1)))) d |= 16;
        if (up && c > 0 && !(dg[i]! & 2) && walk[i + cols - 1] && (((mk & 2) && (moves[i - 1]! & 4)) || ((mk & 4) && (moves[i + cols]! & 2)))) d |= 32;
        // south-east of i is the north-west move of the cell there, and south-west the north-east move of that one
        if (down && c < cols - 1 && walk[i - cols + 1] && !(dg[i - cols + 1]! & 2) && (((mk & 1) && (moves[i + 1]! & 8)) || ((mk & 8) && (moves[i - cols]! & 1)))) d |= 64;
        if (down && c > 0 && walk[i - cols - 1] && !(dg[i - cols - 1]! & 1) && (((mk & 2) && (moves[i - 1]! & 8)) || ((mk & 8) && (moves[i - cols]! & 2)))) d |= 128;
      } else {
        // NE: east then north, and north then east
        if ((mk & 1) && (mk & 4) && (moves[i + 1]! & 4) && (moves[i + cols]! & 1)) d |= 16;
        if ((mk & 2) && (mk & 4) && (moves[i - 1]! & 4) && (moves[i + cols]! & 2)) d |= 32;
        if ((mk & 1) && (mk & 8) && (moves[i + 1]! & 8) && (moves[i - cols]! & 1)) d |= 64;
        if ((mk & 2) && (mk & 8) && (moves[i - 1]! & 8) && (moves[i - cols]! & 2)) d |= 128;
      }
      moves[i] = mk | d;
    }
  }

  /** Solve a1 (T - t1)² + a2 (T - t2)² = s² for the larger root; fall back to one axis when the root would not be causal. */
  const combine = (t1: number, a1: number, n1: number, t2: number, a2: number, n2: number, s: number, spacing: number): number => {
    // With one axis only, the wave is taken to arrive straight along it, to first order. (The second-order form would
    // assume the field is smooth along that axis, which it is not beside a source or a wall corner, and would then
    // report a time shorter than the straight line allows.)
    const lo = n1 < n2 ? n1 : n2;
    const one = lo + s * spacing;
    if (n1 === Infinity || n2 === Infinity) return one;
    const A = a1 + a2;
    const B = a1 * t1 + a2 * t2;
    const C = a1 * t1 * t1 + a2 * t2 * t2 - s * s;
    const disc = B * B - A * C;
    if (disc >= 0) {
      const root = (B + Math.sqrt(disc)) / A;
      if (root >= n1 && root >= n2) return root;
    }
    return one;
  };

  const invH2 = 1 / (h * h);
  const invD2 = 1 / (hd * hd);
  /**
   * The value the wave would give cell `idx` from its settled neighbours. Each of the four axes (east-west, north-south
   * and the two diagonals) contributes its smaller settled neighbour. The second-order difference along an axis is used
   * only where the field is smooth there: three settled cells in a row whose two differences agree. Beside a source or
   * a wall corner the wavefront is tightly curved, and the second-order formula would report less than the
   * straight-line time. (Written out axis by axis: this is the innermost loop of every routing field.)
   */
  const solve = (idx: number): number => {
    const mk = moves[idx]!;
    const s = 1 / (speedArr ? speedArr[idx]! : speedNum); // slowness
    let xN = Infinity;
    let xJ = -1;
    let xO = 0;
    let xB = 0;
    if (mk & 1) { const nb = idx + 1; if (state[nb] === KNOWN) { xN = T[nb]!; xJ = nb; xO = 1; xB = 1; } }
    if (mk & 2) { const nb = idx + -1; if (state[nb] === KNOWN && T[nb]! < xN) { xN = T[nb]!; xJ = nb; xO = -1; xB = 2; } }
    let xT = xN;
    let xA = invH2;
    if (second && xJ >= 0 && (moves[xJ]! & xB)) {
      const j2 = xJ + xO;
      if (state[j2] === KNOWN && (moves[j2]! & xB)) {
        const t2 = T[j2]!;
        const j3 = j2 + xO;
        if (t2 <= xN && state[j3] === KNOWN) {
          const d1 = xN - t2;
          if (Math.abs(d1 - (t2 - T[j3]!)) <= SMOOTH * d1) { xT = (4 * xN - t2) / 3; xA = 2.25 * invH2; }
        }
      }
    }
    let yN = Infinity;
    let yJ = -1;
    let yO = 0;
    let yB = 0;
    if (mk & 4) { const nb = idx + cols; if (state[nb] === KNOWN) { yN = T[nb]!; yJ = nb; yO = cols; yB = 4; } }
    if (mk & 8) { const nb = idx + -cols; if (state[nb] === KNOWN && T[nb]! < yN) { yN = T[nb]!; yJ = nb; yO = -cols; yB = 8; } }
    let yT = yN;
    let yA = invH2;
    if (second && yJ >= 0 && (moves[yJ]! & yB)) {
      const j2 = yJ + yO;
      if (state[j2] === KNOWN && (moves[j2]! & yB)) {
        const t2 = T[j2]!;
        const j3 = j2 + yO;
        if (t2 <= yN && state[j3] === KNOWN) {
          const d1 = yN - t2;
          if (Math.abs(d1 - (t2 - T[j3]!)) <= SMOOTH * d1) { yT = (4 * yN - t2) / 3; yA = 2.25 * invH2; }
        }
      }
    }
    let best = combine(xT, xA, xN, yT, yA, yN, s, h);
    if (first || !(mk & 240)) return best;
    let pN = Infinity;
    let pJ = -1;
    let pO = 0;
    let pB = 0;
    if (mk & 16) { const nb = idx + cols + 1; if (state[nb] === KNOWN) { pN = T[nb]!; pJ = nb; pO = cols + 1; pB = 16; } }
    if (mk & 128) { const nb = idx + -cols - 1; if (state[nb] === KNOWN && T[nb]! < pN) { pN = T[nb]!; pJ = nb; pO = -cols - 1; pB = 128; } }
    let pT = pN;
    let pA = invD2;
    if (second && pJ >= 0 && (moves[pJ]! & pB)) {
      const j2 = pJ + pO;
      if (state[j2] === KNOWN && (moves[j2]! & pB)) {
        const t2 = T[j2]!;
        const j3 = j2 + pO;
        if (t2 <= pN && state[j3] === KNOWN) {
          const d1 = pN - t2;
          if (Math.abs(d1 - (t2 - T[j3]!)) <= SMOOTH * d1) { pT = (4 * pN - t2) / 3; pA = 2.25 * invD2; }
        }
      }
    }
    let qN = Infinity;
    let qJ = -1;
    let qO = 0;
    let qB = 0;
    if (mk & 32) { const nb = idx + cols - 1; if (state[nb] === KNOWN) { qN = T[nb]!; qJ = nb; qO = cols - 1; qB = 32; } }
    if (mk & 64) { const nb = idx + -cols + 1; if (state[nb] === KNOWN && T[nb]! < qN) { qN = T[nb]!; qJ = nb; qO = -cols + 1; qB = 64; } }
    let qT = qN;
    let qA = invD2;
    if (second && qJ >= 0 && (moves[qJ]! & qB)) {
      const j2 = qJ + qO;
      if (state[j2] === KNOWN && (moves[j2]! & qB)) {
        const t2 = T[j2]!;
        const j3 = j2 + qO;
        if (t2 <= qN && state[j3] === KNOWN) {
          const d1 = qN - t2;
          if (Math.abs(d1 - (t2 - T[j3]!)) <= SMOOTH * d1) { qT = (4 * qN - t2) / 3; qA = 2.25 * invD2; }
        }
      }
    }
    if (pN < Infinity || qN < Infinity) {
      const dv = combine(pT, pA, pN, qT, qA, qN, s, hd);
      if (dv < best) best = dv;
    }
    return best;
  };

  const relax = (nb: number, settled: number): void => {
    // a cell that already has a value no later than the one just settled cannot be improved by it
    if (state[nb] === KNOWN || T[nb]! <= settled) return;
    const t = Math.fround(solve(nb)); // T is Float32: compare like with like or valid entries look stale
    if (t < T[nb]!) {
      T[nb] = t;
      state[nb] = TRIAL;
      hPush(nb);
    }
  };
  const neighbours = (idx: number): void => {
    const mk = moves[idx]!;
    const t = T[idx]!;
    if (mk & 8) relax(idx - cols, t);
    if (mk & 4) relax(idx + cols, t);
    if (mk & 2) relax(idx - 1, t);
    if (mk & 1) relax(idx + 1, t);
    if (!(mk & 240)) return;
    if (mk & 16) relax(idx + cols + 1, t);
    if (mk & 32) relax(idx + cols - 1, t);
    if (mk & 64) relax(idx - cols + 1, t);
    if (mk & 128) relax(idx - cols - 1, t);
  };

  if (seedT) {
    // seeded sources enter the queue with their own value and are settled in order like any other cell
    for (let k = 0; k < sources.length; k++) {
      const s = sources[k]!;
      if (s < 0 || s >= n || !walk[s]) continue;
      const t = Math.fround(seedT[k]!);
      if (t < T[s]!) { T[s] = t; state[s] = TRIAL; hPush(s); }
    }
  } else {
    for (const s of sources) {
      if (s < 0 || s >= n || !walk[s]) continue;
      T[s] = 0;
      state[s] = KNOWN;
    }
    for (const s of sources) if (s >= 0 && s < n && walk[s]) neighbours(s);
  }

  while (hN > 0) {
    const val = hTake();
    state[val] = KNOWN;
    neighbours(val);
  }
  return T;
}

/** Specification signature: boolean grid + Cell sources + per-cell speed field. */
export function fastMarching(
  walkable: boolean[][],
  sourceCells: Cell[],
  speedField: number[][],
  metresPerCell: number,
): Float32Array {
  const rows = walkable.length;
  const cols = rows ? walkable[0]!.length : 0;
  const walk = new Uint8Array(rows * cols);
  const speed = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      walk[r * cols + c] = walkable[r]![c] ? 1 : 0;
      speed[r * cols + c] = speedField[r]![c]!;
    }
  return fastMarchingFlat(
    walk,
    rows,
    cols,
    sourceCells.map((s) => s.row * cols + s.col),
    speed,
    metresPerCell,
  );
}
