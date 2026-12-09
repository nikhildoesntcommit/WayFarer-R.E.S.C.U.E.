import { doorWallThickness } from '../draw/walls';
import { CSM } from '../constants';
import type { Cell, Plan, WorldPoint, WorldPolygon } from '../types';
import { boundingBox, pointInPolygon } from '../utils/geo';
import { buildSolidIndex, moveBlocked, nearestSolid, solidEdges, type SolidIndex } from './geometry';
import { hyp } from '../utils/dmath';
import { segmentsCrossProperly } from '../utils/segments';

export interface DoorLine {
  id: string;
  isExit: boolean;
  widthM: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** unit normal; for a final exit it points OUT of the building */
  nx: number;
  ny: number;
}

export interface Grid {
  rows: number;
  cols: number;
  metresPerCell: number;
  /** World coordinates of the grid's lower-left corner. Row r spans y in [originY + r*m, originY + (r+1)*m). */
  originX: number;
  originY: number;
  /** Specification shape: walkable[row][col]. */
  walkable: boolean[][];
  /** Same information, flat and typed (row-major) for the hot loops. */
  walk: Uint8Array;
  /** Cells whose centre lies inside a wall (before door openings were cleared). */
  wallBlocked: Uint8Array;
  /** Every door's opening cells (the cells straight in front of and inside the opening). */
  doors: Map<string, Cell[]>;
  /** Opening cells of exit doors only. */
  exits: Map<string, Cell[]>;
  /** Distance (m) from each opening cell's centre to the door line, parallel to `doors`. */
  doorDist: Map<string, number[]>;
  /** Blocked links between neighbouring cells: bit 1 = to the east neighbour, bit 2 = to the north neighbour. */
  links: Uint8Array;
  /**
   * Blocked diagonal moves, from the exact wall geometry: bit 1 = to the north-east neighbour, bit 2 = to the north-west
   * neighbour. A diagonal step is open when the straight line between the two cell centres meets no solid edge, so the
   * routing wave can pass a wall corner the way a person does instead of going round one extra cell (ENG-05).
   */
  diag: Uint8Array;
  /** Exact wall faces, door jambs and obstacle outlines. */
  solid: SolidIndex;
  /** Door centre-lines, indexed like `doorIndex`. */
  doorLines: DoorLine[];
  doorIndex: SolidIndex;
  /** Distance (m) from each cell centre to the nearest solid edge, capped at the index reach. */
  wallDist: Float32Array;
  /** 1 where the floor is a gap narrower than a body (walls close on both sides): passable, but only by sidling through. */
  tight: Uint8Array;
  /** Walking-speed factor per cell (stairs, ramps, seating); null when the whole floor is level and open. */
  speedFactor: Float32Array | null;
}

export const cellIndex = (g: Pick<Grid, 'cols'>, row: number, col: number): number => row * g.cols + col;

export function cellOfPoint(g: Pick<Grid, 'originX' | 'originY' | 'metresPerCell' | 'rows' | 'cols'>, x: number, y: number): Cell | null {
  const col = Math.floor((x - g.originX) / g.metresPerCell);
  const row = Math.floor((y - g.originY) / g.metresPerCell);
  if (row < 0 || col < 0 || row >= g.rows || col >= g.cols) return null;
  return { row, col };
}

export function cellCentre(g: Pick<Grid, 'originX' | 'originY' | 'metresPerCell' | 'cols'>, idx: number): WorldPoint {
  const row = (idx / g.cols) | 0;
  const col = idx - row * g.cols;
  return { x: g.originX + (col + 0.5) * g.metresPerCell, y: g.originY + (row + 0.5) * g.metresPerCell };
}

/** Does the polygon overlap the axis-aligned square [x0,x1]x[y0,y1]? (Conservative: touching counts.) */
export function polygonTouchesRect(poly: WorldPolygon, x0: number, y0: number, x1: number, y1: number): boolean {
  // allocates nothing: it runs for every cell under every wall when an outline is traced after each edit (ENG-17).
  // The same three tests as ever (a vertex in the rectangle, its centre in the polygon, an edge crossing a side).
  for (const p of poly) if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) return true;
  const px = (x0 + x1) / 2, py = (y0 + y1) / 2;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  if (inside) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (
      segmentsCrossProperly(a.x, a.y, b.x, b.y, x0, y0, x1, y0) ||
      segmentsCrossProperly(a.x, a.y, b.x, b.y, x1, y0, x1, y1) ||
      segmentsCrossProperly(a.x, a.y, b.x, b.y, x1, y1, x0, y1) ||
      segmentsCrossProperly(a.x, a.y, b.x, b.y, x0, y1, x0, y0)
    ) return true;
  }
  return false;
}

/** Is the link between two neighbouring cells open? (i and j must be 4-neighbours.) */
export function linkOpen(g: Pick<Grid, 'links' | 'cols'>, i: number, j: number): boolean {
  const lo = i < j ? i : j;
  return !(g.links[lo]! & (i - j === 1 || j - i === 1 ? 1 : 2));
}

/**
 * Plan -> navigation grid (V4).
 *  - a cell is floor when its centre is inside the outline and not inside a wall or an obstacle;
 *  - walls do NOT eat cells: each wall face is an exact solid edge (engine/geometry.ts) and a link between two neighbouring
 *    cells is closed when a solid edge passes between their centres, so a thin wall can never leak and a door keeps its
 *    true width at any grid resolution;
 *  - each door records the floor cells in its opening (exit doors also feed `exits`).
 */
export function rasterize(plan: Plan): Grid {
  const m = plan.metresPerCell;
  const per = plan.buildingPerimeterWorld;
  if (per.length < 3) throw new Error('The plan has no closed perimeter.');
  const bb = boundingBox(per);
  const rows = Math.max(1, Math.ceil((bb.maxY - bb.minY) / m - 1e-9));
  const cols = Math.max(1, Math.ceil((bb.maxX - bb.minX) / m - 1e-9));
  const n = rows * cols;
  const walk = new Uint8Array(n);
  const wallBlocked = new Uint8Array(n);
  const originX = bb.minX;
  const originY = bb.minY;
  const base = { originX, originY, metresPerCell: m, cols, rows };

  for (let i = 0; i < n; i++) if (pointInPolygon(cellCentre(base, i), per)) walk[i] = 1;

  const forPolygonCells = (poly: WorldPolygon, fn: (idx: number) => void) => {
    if (poly.length < 3) return;
    const pb = boundingBox(poly);
    const c0 = Math.max(0, Math.floor((pb.minX - originX) / m));
    const c1 = Math.min(cols - 1, Math.floor((pb.maxX - originX) / m));
    const r0 = Math.max(0, Math.floor((pb.minY - originY) / m));
    const r1 = Math.min(rows - 1, Math.floor((pb.maxY - originY) / m));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        if (pointInPolygon({ x: originX + (c + 0.5) * m, y: originY + (r + 0.5) * m }, poly)) fn(r * cols + c);
      }
  };
  for (const w of plan.wallsWorld) forPolygonCells(w, (i) => { walk[i] = 0; wallBlocked[i] = 1; });
  for (const o of plan.obstaclesWorld) forPolygonCells(o, (i) => { walk[i] = 0; });

  const edges = solidEdges(plan);
  const solid = buildSolidIndex(edges, bb.minX, bb.minY, bb.maxX, bb.maxY, Math.max(0.8, m * 1.5));

  // ---- doors ----
  const doors = new Map<string, Cell[]>();
  const exits = new Map<string, Cell[]>();
  const doorDist = new Map<string, number[]>();
  const doorLines: DoorLine[] = [];
  for (const d of plan.doors) {
    const half = doorWallThickness(plan, d.wallId) / 2;
    const dx = d.endWorld.x - d.startWorld.x;
    const dy = d.endWorld.y - d.startWorld.y;
    const len = hyp(dx, dy) || 1e-9;
    const ux = dx / len;
    const uy = dy / len;
    let nx = -uy;
    let ny = ux;
    const reach = half + m;
    const c0 = Math.max(0, Math.floor((Math.min(d.startWorld.x, d.endWorld.x) - reach - originX) / m));
    const c1 = Math.min(cols - 1, Math.floor((Math.max(d.startWorld.x, d.endWorld.x) + reach - originX) / m));
    const r0 = Math.max(0, Math.floor((Math.min(d.startWorld.y, d.endWorld.y) - reach - originY) / m));
    const r1 = Math.min(rows - 1, Math.floor((Math.max(d.startWorld.y, d.endWorld.y) + reach - originY) / m));
    // 1. every cell the opening passes through becomes floor (on a coarse grid the cell centre may lie in the wall or
    //    just outside the outline; the solid edges, not the cells, are what keep people inside)
    const doorRect = [
      { x: d.startWorld.x + nx * half, y: d.startWorld.y + ny * half }, { x: d.endWorld.x + nx * half, y: d.endWorld.y + ny * half },
      { x: d.endWorld.x - nx * half, y: d.endWorld.y - ny * half }, { x: d.startWorld.x - nx * half, y: d.startWorld.y - ny * half },
    ];
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const i = r * cols + c;
        if (walk[i]) continue;
        const x0 = originX + c * m;
        const y0 = originY + r * m;
        if (polygonTouchesRect(doorRect, x0, y0, x0 + m, y0 + m)) { walk[i] = 1; wallBlocked[i] = 0; }
      }
    // 2. opening cells: floor cells straight in front of (or inside) the opening
    const cells: Cell[] = [];
    const dists: number[] = [];
    const maxPerp = half + m * 0.75;
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        if (!walk[r * cols + c]) continue;
        const px = originX + (c + 0.5) * m - d.startWorld.x;
        const py = originY + (r + 0.5) * m - d.startWorld.y;
        const along = px * ux + py * uy;
        const perp = Math.abs(-px * uy + py * ux);
        if (along >= 0 && along <= len && perp <= maxPerp) { cells.push({ row: r, col: c }); dists.push(perp); }
      }
    if (cells.length === 0) {
      // a door narrower than the grid, or drawn off the floor: use the floor cell nearest to its middle
      const mx = (d.startWorld.x + d.endWorld.x) / 2;
      const my = (d.startWorld.y + d.endWorld.y) / 2;
      let best = -1;
      let bd = Infinity;
      for (let r = r0; r <= r1; r++)
        for (let c = c0; c <= c1; c++) {
          if (!walk[r * cols + c]) continue;
          const dd = hyp(originX + (c + 0.5) * m - mx, originY + (r + 0.5) * m - my);
          if (dd < bd) { bd = dd; best = r * cols + c; }
        }
      if (best < 0) {
        const cell = cellOfPoint(base, mx, my);
        if (cell) { best = cell.row * cols + cell.col; walk[best] = 1; wallBlocked[best] = 0; bd = 0; }
      }
      if (best >= 0) { cells.push({ row: (best / cols) | 0, col: best % cols }); dists.push(bd); }
    }
    doors.set(d.id, cells);
    doorDist.set(d.id, dists);
    if (d.isExit) {
      exits.set(d.id, cells);
      // the normal of an exit points away from the building
      const mx = (d.startWorld.x + d.endWorld.x) / 2;
      const my = (d.startWorld.y + d.endWorld.y) / 2;
      const off = half + 0.3;
      const inA = pointInPolygon({ x: mx + nx * off, y: my + ny * off }, per);
      const inB = pointInPolygon({ x: mx - nx * off, y: my - ny * off }, per);
      if (inA && !inB) { nx = -nx; ny = -ny; }
    }
    doorLines.push({ id: d.id, isExit: d.isExit, widthM: d.widthM, ax: d.startWorld.x, ay: d.startWorld.y, bx: d.endWorld.x, by: d.endWorld.y, nx, ny });
  }
  const doorEdges = new Float64Array(doorLines.length * 4);
  doorLines.forEach((l, i) => doorEdges.set([l.ax, l.ay, l.bx, l.by], 4 * i));
  const doorIndex = buildSolidIndex(doorEdges, bb.minX, bb.minY, bb.maxX, bb.maxY, 0.6);

  // ---- links and wall distance ----
  const links = new Uint8Array(n);
  const diag = new Uint8Array(n);
  const wallDist = new Float32Array(n);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = originX + (c + 0.5) * m;
      const y = originY + (r + 0.5) * m;
      let bits = 0;
      if (c === cols - 1 || !walk[i] || !walk[i + 1] || moveBlocked(solid, x, y, x + m, y)) bits |= 1;
      if (r === rows - 1 || !walk[i] || !walk[i + cols] || moveBlocked(solid, x, y, x, y + m)) bits |= 2;
      links[i] = bits;
      let dbits = 0;
      if (c === cols - 1 || r === rows - 1 || !walk[i] || !walk[i + cols + 1] || moveBlocked(solid, x, y, x + m, y + m)) dbits |= 1;
      if (c === 0 || r === rows - 1 || !walk[i] || !walk[i + cols - 1] || moveBlocked(solid, x, y, x - m, y + m)) dbits |= 2;
      diag[i] = dbits;
      wallDist[i] = walk[i] ? Math.min(solid.reachM, nearestSolid(solid, x, y)) : 0;
    }

  // a cell is "tight" when neither it nor any cell next to it has a body's clearance from the walls
  const tight = new Uint8Array(n);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!walk[i] || wallDist[i]! >= CSM.squeezeBelowM) continue;
      let roomy = false;
      for (let dr = -1; dr <= 1 && !roomy; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
          const j = rr * cols + cc;
          if (walk[j] && wallDist[j]! >= CSM.clearanceFullM && !moveBlocked(solid, originX + (c + 0.5) * m, originY + (r + 0.5) * m, originX + (cc + 0.5) * m, originY + (rr + 0.5) * m)) { roomy = true; break; }
        }
      if (!roomy) tight[i] = 1;
    }

  let speedFactor: Float32Array | null = null;
  for (const z of plan.zones ?? []) {
    if (z.polygonWorld.length < 3 || !(z.speedFactor > 0) || z.speedFactor >= 1) continue;
    speedFactor ??= new Float32Array(n).fill(1);
    const sf = speedFactor;
    forPolygonCells(z.polygonWorld, (i) => { sf[i] = Math.min(sf[i]!, Math.max(0.2, z.speedFactor)); });
  }

  return {
    rows, cols, metresPerCell: m, originX, originY,
    walkable: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => walk[r * cols + c] === 1)),
    walk, wallBlocked, doors, exits, doorDist, links, diag, solid, doorLines, doorIndex, wallDist, tight, speedFactor,
  };
}

/** Close, in copies of `links` and `diag`, every grid link that crosses one of the given door lines. */
export function closeLinksAtDoors(g: Grid, doorIdx: Iterable<number>, base?: { links: Uint8Array; diag: Uint8Array }): { links: Uint8Array; diag: Uint8Array } {
  const links = (base?.links ?? g.links).slice();
  const diag = (base?.diag ?? g.diag).slice();
  const { rows, cols, metresPerCell: m, originX, originY } = g;
  const cx = (c: number) => originX + (c + 0.5) * m;
  const cy = (r: number) => originY + (r + 0.5) * m;
  for (const k of doorIdx) {
    const l = g.doorLines[k]!;
    const c0 = Math.max(0, Math.floor((Math.min(l.ax, l.bx) - originX) / m) - 2);
    const c1 = Math.min(cols - 1, Math.floor((Math.max(l.ax, l.bx) - originX) / m) + 2);
    const r0 = Math.max(0, Math.floor((Math.min(l.ay, l.by) - originY) / m) - 2);
    const r1 = Math.min(rows - 1, Math.floor((Math.max(l.ay, l.by) - originY) / m) + 2);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const i = r * cols + c;
      if (c + 1 < cols && segmentsCrossProperly(cx(c), cy(r), cx(c + 1), cy(r), l.ax, l.ay, l.bx, l.by)) links[i] = links[i]! | 1;
      if (r + 1 < rows && segmentsCrossProperly(cx(c), cy(r), cx(c), cy(r + 1), l.ax, l.ay, l.bx, l.by)) links[i] = links[i]! | 2;
      if (r + 1 < rows && c + 1 < cols && segmentsCrossProperly(cx(c), cy(r), cx(c + 1), cy(r + 1), l.ax, l.ay, l.bx, l.by)) diag[i] = diag[i]! | 1;
      if (r + 1 < rows && c > 0 && segmentsCrossProperly(cx(c), cy(r), cx(c - 1), cy(r + 1), l.ax, l.ay, l.bx, l.by)) diag[i] = diag[i]! | 2;
    }
  }
  return { links, diag };
}

/**
 * ENG-07: the links of the grid with every door narrower than `minWidthM` closed, as a wheelchair user meets them.
 * Returns null when no door is that narrow (the ordinary links serve everyone).
 */
export function linksClosedAtNarrowDoors(g: Grid, minWidthM: number): { links: Uint8Array; diag: Uint8Array; narrow: Uint8Array } | null {
  const narrow = new Uint8Array(g.doorLines.length);
  const idx: number[] = [];
  g.doorLines.forEach((l, k) => { if (l.widthM < minWidthM - 1e-9) { narrow[k] = 1; idx.push(k); } });
  if (idx.length === 0) return null;
  return { ...closeLinksAtDoors(g, idx), narrow };
}
