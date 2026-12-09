/**
 * SCAN-01. A scanned room compared with the room as measured by hand (laser or tape), the way the field protocol
 * (`docs/scan/field-protocol.md`) defines the errors: wall lengths, corner positions after the best rigid fit, area,
 * doors found, missed and invented, door widths and positions, ceiling height. Nobody has to say which scanned wall is
 * which measured wall: the scanned outline is fitted onto the measured one.
 */
import type { WorldPoint } from '../../types';

export const REFERENCE_FORMAT = 'wayfarer-field-reference';

/** A room as measured by hand. Corners are lettered A, B, C ... clockwise; wall k runs from corner k to corner k+1. */
export interface FieldReference {
  format: typeof REFERENCE_FORMAT;
  version: 1;
  room: string;
  /** every wall, corner to corner, at about 1.5 m above the floor (mean of two readings), metres */
  walls: { lengthM: number; /** inside angle at the corner where this wall ends; 90 unless given (270 for an inside corner of an L) */ cornerDeg?: number }[];
  /** measured diagonals between corners (0 = A), metres: a check on the shape */
  diagonals?: { from: number; to: number; lengthM: number }[];
  /** clear width of each door, and the distance from the wall's first corner to the near edge of the opening */
  doors?: { wall: number; fromCornerM: number; widthM: number }[];
  /** ceiling height at one or more places, metres */
  ceilingM?: number[];
  notes?: string;
}

/** The scan's side of the comparison. */
export interface ScannedRoom {
  outline: WorldPoint[];
  doors: { a: WorldPoint; b: WorldPoint }[];
  ceilingM?: number;
  /** indices (from 0, outline order) of walls drawn without measurements */
  inferredWalls?: number[];
}

export type TargetClass = 'depth' | 'no-ar' | 'lidar';

/** Part 7 of the plan: the targets, set before any measurement. */
export const TARGETS: Record<TargetClass, { lengthAbsM: number; lengthRel: number; shareOfWalls: number; area: number; doorsFound: number; doorWidthM?: number; label: string }> = {
  depth: { lengthAbsM: 0.08, lengthRel: 0.025, shareOfWalls: 1, area: 0.04, doorsFound: 0.85, label: 'Depth without LiDAR' },
  'no-ar': { lengthAbsM: 0, lengthRel: 0.05, shareOfWalls: 1, area: 0.08, doorsFound: 0, label: 'No AR (one-spot trace and older methods)' },
  lidar: { lengthAbsM: 0.03, lengthRel: 0.01, shareOfWalls: 0.95, area: 0.02, doorsFound: 0.95, doorWidthM: 0.05, label: 'LiDAR' },
};

export interface Comparison {
  /** how well the hand measurements agree with themselves */
  reference: { closureM: number; diagonals: { from: number; to: number; measuredM: number; fromWallsM: number }[]; areaM2: number };
  scannedCorners: number;
  referenceCorners: number;
  /** after the best rigid fit, per reference corner: distance to the scanned corner it was matched to (m) */
  corners: { corner: string; errorM: number; /** scanned inside angle minus measured, degrees (NaN when a neighbour is missing) */ angleErrorDeg: number }[];
  /** per reference wall that has a scanned counterpart */
  walls: { wall: string; referenceM: number; scannedM: number; errorM: number; relative: number; inferred: boolean }[];
  missingWalls: string[];
  area: { referenceM2: number; scannedM2: number; relative: number };
  doors: { found: { wall: string; widthErrorM: number; positionErrorM: number }[]; missed: string[]; invented: number };
  ceiling?: { referenceM: number; scannedM: number; errorM: number };
  fit: { rmsM: number; rotationDeg: number };
}

const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : `${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`);
const wallName = (i: number, n: number): string => `${letter(i)}${letter((i + 1) % n)}`;

function polygonArea(p: WorldPoint[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[i]!; const r = p[(i + 1) % p.length]!; a += q.x * r.y - r.x * q.y; }
  return a / 2;
}

/**
 * The measured room as an outline: walk clockwise from A along +x, turning at each corner by its inside angle. The
 * small misclosure of real measurements is spread along the walls in proportion to their length (Bowditch).
 */
export function referenceOutline(ref: FieldReference): { corners: WorldPoint[]; closureM: number } {
  const pts: WorldPoint[] = [{ x: 0, y: 0 }];
  let heading = 0;
  let x = 0;
  let y = 0;
  ref.walls.forEach((w, i) => {
    x += Math.cos(heading) * w.lengthM;
    y += Math.sin(heading) * w.lengthM;
    if (i < ref.walls.length - 1) pts.push({ x, y });
    // clockwise: turn right by (180 - inside angle)
    heading -= ((180 - (w.cornerDeg ?? 90)) * Math.PI) / 180;
  });
  const closure = Math.hypot(x, y);
  const total = ref.walls.reduce((s, w) => s + w.lengthM, 0);
  let run = 0;
  const corners = pts.map((p, i) => {
    if (i > 0) run += ref.walls[i - 1]!.lengthM;
    const k = total > 0 ? run / total : 0;
    return { x: p.x - x * k, y: p.y - y * k };
  });
  return { corners, closureM: closure };
}

interface Rigid { c: number; s: number; tx: number; ty: number }
const apply = (t: Rigid, p: WorldPoint): WorldPoint => ({ x: t.c * p.x - t.s * p.y + t.tx, y: t.s * p.x + t.c * p.y + t.ty });

/** Best rotation and translation taking `from[i]` onto `to[i]` (least squares; no scaling, no mirroring). */
function kabsch(from: WorldPoint[], to: WorldPoint[]): Rigid {
  const n = from.length;
  const fx = from.reduce((s, p) => s + p.x, 0) / n;
  const fy = from.reduce((s, p) => s + p.y, 0) / n;
  const tx = to.reduce((s, p) => s + p.x, 0) / n;
  const ty = to.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const ax = from[i]!.x - fx; const ay = from[i]!.y - fy;
    const bx = to[i]!.x - tx; const by = to[i]!.y - ty;
    sxx += ax * bx + ay * by;
    sxy += ax * by - ay * bx;
  }
  const th = Math.atan2(sxy, sxx);
  const c = Math.cos(th);
  const s = Math.sin(th);
  return { c, s, tx: tx - (c * fx - s * fy), ty: ty - (s * fx + c * fy) };
}

const ccw = (p: WorldPoint[]): WorldPoint[] => (polygonArea(p) < 0 ? [...p].reverse() : p);

/** A scanned doorway whose centre is this close to a measured door's is that door. */
const DOOR_MATCH_M = 0.75;
/** Fits whose corner RMS differs by less than this are equally good: doors decide between them. */
const EQUALLY_GOOD_M = 0.05;

function refDoorCentres(ref: FieldReference, refCw: WorldPoint[]) {
  const n = refCw.length;
  return (ref.doors ?? []).map((d) => {
    const a = refCw[d.wall]!;
    const b = refCw[(d.wall + 1) % n]!;
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / L;
    const uy = (b.y - a.y) / L;
    const along = d.fromCornerM + d.widthM / 2;
    return { wall: d.wall, widthM: d.widthM, cx: a.x + ux * along, cy: a.y + uy * along, ux, uy };
  });
}

export function compareScan(scan: ScannedRoom, ref: FieldReference): Comparison {
  const { corners: refCw, closureM } = referenceOutline(ref);
  const n = refCw.length;
  // the reference is lettered clockwise; work counter-clockwise, remembering the letters
  const refIdx = refCw.map((_, i) => i).reverse();
  const R = refIdx.map((i) => refCw[i]!);
  const scanCcw = ccw(scan.outline);
  const reversedScan = polygonArea(scan.outline) < 0;
  const m = scanCcw.length;

  // correspondence: equal corner counts try every rotation of the order; otherwise nearest corners after a coarse search
  const candidates: { t: Rigid; pair: number[]; rms: number }[] = [];
  const tryPairs = (pair: number[]) => {
    const from = pair.map((j) => scanCcw[j]!);
    const t = kabsch(from, R);
    const rms = Math.sqrt(from.reduce((s, p, i) => { const q = apply(t, p); return s + (q.x - R[i]!.x) ** 2 + (q.y - R[i]!.y) ** 2; }, 0) / n);
    candidates.push({ t, pair, rms });
  };
  if (m === n) {
    for (let sft = 0; sft < n; sft++) tryPairs(R.map((_, i) => (i + sft) % m));
  } else if (m > 0) {
    const cx = scanCcw.reduce((s, p) => s + p.x, 0) / m;
    const cy = scanCcw.reduce((s, p) => s + p.y, 0) / m;
    const rx = R.reduce((s, p) => s + p.x, 0) / n;
    const ry = R.reduce((s, p) => s + p.y, 0) / n;
    for (let deg = 0; deg < 360; deg += 2) {
      const th = (deg * Math.PI) / 180;
      let t: Rigid = { c: Math.cos(th), s: Math.sin(th), tx: 0, ty: 0 };
      t = { ...t, tx: rx - (t.c * cx - t.s * cy), ty: ry - (t.s * cx + t.c * cy) };
      // a few rounds of nearest-corner matching and refitting
      for (let it = 0; it < 4; it++) {
        const moved = scanCcw.map((p) => apply(t, p));
        const pair = R.map((q) => { let bj = 0; let bd = Infinity; moved.forEach((p, j) => { const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < bd) { bd = d; bj = j; } }); return bj; });
        t = kabsch(pair.map((j) => scanCcw[j]!), R);
        if (it === 3) tryPairs(pair);
      }
    }
  }
  // a symmetric room (a rectangle) fits as well turned half round: among fits as good as the best, the one that puts
  // the scanned doors on the measured doors is the room the way it stands
  const bestRms = Math.min(...candidates.map((c) => c.rms));
  const doorCentres = refDoorCentres(ref, refCw);
  const doorMiss = (t: Rigid) => doorCentres.reduce((sum, d) => {
    let bd = DOOR_MATCH_M;
    for (const sd of scan.doors) { const a = apply(t, sd.a); const b = apply(t, sd.b); bd = Math.min(bd, Math.hypot((a.x + b.x) / 2 - d.cx, (a.y + b.y) / 2 - d.cy)); }
    return sum + bd;
  }, 0);
  const fit = candidates.filter((c) => c.rms <= bestRms + EQUALLY_GOOD_M).map((c) => ({ c, miss: doorMiss(c.t) })).sort((a, b) => a.miss - b.miss || a.c.rms - b.c.rms)[0]?.c ?? null;
  const t = fit?.t ?? { c: 1, s: 0, tx: 0, ty: 0 };
  const moved = scanCcw.map((p) => apply(t, p));
  // one scanned corner stands for one measured corner: where two claim it, the nearer keeps it and the other was not found
  const pair = [...(fit?.pair ?? R.map(() => -1))];
  const claim = new Map<number, number>();
  pair.forEach((j, k) => {
    if (j < 0) return;
    const d = Math.hypot(moved[j]!.x - R[k]!.x, moved[j]!.y - R[k]!.y);
    const other = claim.get(j);
    if (other === undefined) { claim.set(j, k); return; }
    const dOther = Math.hypot(moved[j]!.x - R[other]!.x, moved[j]!.y - R[other]!.y);
    if (d < dOther) { pair[other] = -1; claim.set(j, k); } else pair[k] = -1;
  });

  // results in the reference's own lettering
  // inside angle at corner i of a counter-clockwise outline, degrees
  const inside = (P: WorldPoint[], i: number): number => {
    const a = P[(i - 1 + P.length) % P.length]!, b = P[i]!, c = P[(i + 1) % P.length]!;
    const t1 = Math.atan2(a.y - b.y, a.x - b.x), t2 = Math.atan2(c.y - b.y, c.x - b.x);
    let d = ((t1 - t2) * 180) / Math.PI;
    while (d < 0) d += 360;
    while (d >= 360) d -= 360;
    return d;
  };
  const corners = R.map((q, k) => {
    const j = pair[k]!;
    const prev = pair[(k - 1 + n) % n]!, next = pair[(k + 1) % n]!;
    // the angle is comparable only when the scanned corner's neighbours are the measured corner's neighbours
    const sameNeighbours = j >= 0 && prev === (j - 1 + m) % m && next === (j + 1) % m;
    return { corner: letter(refIdx[k]!), errorM: j >= 0 ? Math.hypot(moved[j]!.x - q.x, moved[j]!.y - q.y) : NaN, angleErrorDeg: sameNeighbours ? inside(scanCcw, j) - inside(R, k) : NaN };
  });
  corners.sort((a, b) => a.corner.localeCompare(b.corner));
  const scanOf = new Map<number, number>(); // reference corner (clockwise index) -> scanned corner (ccw index)
  R.forEach((_, k) => scanOf.set(refIdx[k]!, pair[k]!));
  const inferredCcw = new Set((scan.inferredWalls ?? []).map((w) => (reversedScan ? (m - 2 - w + m) % m : w)));
  const walls: Comparison['walls'] = [];
  const missingWalls: string[] = [];
  ref.walls.forEach((w, i) => {
    const a = scanOf.get(i)!;
    const b = scanOf.get((i + 1) % n)!;
    // a scanned wall exists when the two matched corners are neighbours in the scanned outline
    const adjacent = a >= 0 && b >= 0 && ((a + 1) % m === b || (b + 1) % m === a);
    if (!adjacent) { missingWalls.push(wallName(i, n)); return; }
    const scannedM = Math.hypot(moved[a]!.x - moved[b]!.x, moved[a]!.y - moved[b]!.y);
    const ccwWall = (b + 1) % m === a ? b : a;
    walls.push({ wall: wallName(i, n), referenceM: w.lengthM, scannedM, errorM: scannedM - w.lengthM, relative: (scannedM - w.lengthM) / w.lengthM, inferred: inferredCcw.has(ccwWall) });
  });

  const refArea = Math.abs(polygonArea(refCw));
  const scanArea = Math.abs(polygonArea(scan.outline));

  // doors: centre and direction on the reference wall, against the scanned doors moved into the reference frame
  const refDoors = doorCentres;
  const scanDoors = scan.doors.map((d) => {
    const a = apply(t, d.a);
    const b = apply(t, d.b);
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, widthM: Math.hypot(b.x - a.x, b.y - a.y), used: false };
  });
  const found: Comparison['doors']['found'] = [];
  const missed: string[] = [];
  for (const d of refDoors) {
    let bj = -1;
    let bd = DOOR_MATCH_M;
    scanDoors.forEach((s, j) => { if (s.used) return; const dd = Math.hypot(s.cx - d.cx, s.cy - d.cy); if (dd < bd) { bd = dd; bj = j; } });
    const name = `door on ${wallName(d.wall, n)}`;
    if (bj < 0) { missed.push(name); continue; }
    const s = scanDoors[bj]!;
    s.used = true;
    found.push({ wall: wallName(d.wall, n), widthErrorM: s.widthM - d.widthM, positionErrorM: (s.cx - d.cx) * d.ux + (s.cy - d.cy) * d.uy });
  }

  const ceilingRef = ref.ceilingM?.length ? ref.ceilingM.reduce((s, v) => s + v, 0) / ref.ceilingM.length : undefined;
  const dist = (i: number, j: number) => Math.hypot(refCw[i]!.x - refCw[j]!.x, refCw[i]!.y - refCw[j]!.y);
  return {
    reference: {
      closureM,
      diagonals: (ref.diagonals ?? []).map((d) => ({ from: d.from, to: d.to, measuredM: d.lengthM, fromWallsM: dist(d.from, d.to) })),
      areaM2: refArea,
    },
    scannedCorners: m,
    referenceCorners: n,
    corners,
    walls,
    missingWalls,
    area: { referenceM2: refArea, scannedM2: scanArea, relative: (scanArea - refArea) / refArea },
    doors: { found, missed, invented: scanDoors.filter((s) => !s.used).length },
    ...(ceilingRef !== undefined && scan.ceilingM !== undefined ? { ceiling: { referenceM: ceilingRef, scannedM: scan.ceilingM, errorM: scan.ceilingM - ceilingRef } } : {}),
    fit: { rmsM: fit?.rms ?? NaN, rotationDeg: (Math.atan2(t.s, t.c) * 180) / Math.PI },
  };
}

export interface Verdict { met: boolean; lengths: { within: number; total: number }; area: boolean; doors: { found: number; total: number; ok: boolean }; widthsOk?: boolean; reasons: string[] }

/** Does one scan meet the Part 7 target for its kind of method? */
export function judge(c: Comparison, cls: TargetClass): Verdict {
  const T = TARGETS[cls];
  const tol = (w: Comparison['walls'][number]) => Math.max(T.lengthAbsM, T.lengthRel * w.referenceM);
  const within = c.walls.filter((w) => Math.abs(w.errorM) <= tol(w)).length;
  const total = c.walls.length + c.missingWalls.length;
  const lengthsOk = total > 0 && within / total >= T.shareOfWalls - 1e-9;
  const areaOk = Math.abs(c.area.relative) <= T.area;
  const doorTotal = c.doors.found.length + c.doors.missed.length;
  const doorsOk = doorTotal === 0 || c.doors.found.length / doorTotal >= T.doorsFound - 1e-9;
  const widthsOk = T.doorWidthM === undefined ? undefined : c.doors.found.every((d) => Math.abs(d.widthErrorM) <= T.doorWidthM!);
  const reasons: string[] = [];
  if (!lengthsOk) reasons.push(`${total - within} of ${total} walls outside the length tolerance`);
  if (!areaOk) reasons.push(`area off by ${(c.area.relative * 100).toFixed(1)} % (target ${(T.area * 100).toFixed(0)} %)`);
  if (!doorsOk) reasons.push(`${c.doors.found.length} of ${doorTotal} doors found`);
  if (widthsOk === false) reasons.push('a door width is outside 5 cm');
  return { met: lengthsOk && areaOk && doorsOk && widthsOk !== false, lengths: { within, total }, area: areaOk, doors: { found: c.doors.found.length, total: doorTotal, ok: doorsOk }, widthsOk, reasons };
}
