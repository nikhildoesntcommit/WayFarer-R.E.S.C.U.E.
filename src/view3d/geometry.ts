/**
 * RES-17 (A1). The plan model as 3-D geometry, for the 3-D view and for export. A view only: nothing here is read by the
 * simulation, and nothing here changes a plan.
 *
 * Pure arithmetic, no 3-D library: plain triangle lists, so that it is tested in Node and the 3-D library is loaded
 * only when the 3-D view is opened (A2).
 *
 * Coordinates: plan metres, z up (x and y as on the plan, z the height above the building datum). The view turns them
 * into its own frame.
 *
 * Heights the plan does not record are drawn at stated defaults (`DEFAULTS`), and `assumed` says which were used:
 *  - the level's floor-to-ceiling height: `container.heightM` (format level height), else 2.7 m;
 *  - doors: no head height is recorded; drawn 2.1 m high (or 0.1 m below the ceiling in a lower room);
 *  - windows: the sill is recorded (`sillM`) or 0.9 m; the head is 2.1 m;
 *  - furniture: the height a scan or the 3-D layout recorded (`obstacleHeights`), else one chosen from its label (`furnitureHeight`);
 *  - stairs rise one storey along their longer side; ramps rise 1 in 12 along it, at most one storey.
 */
import type { Plan, WallSegment, WorldPoint, WorldPolygon } from '../types';
import { SIM } from '../constants';
import { polygonArea } from '../utils/geo';

export const DEFAULTS = {
  levelHeightM: 2.7,
  doorHeadM: 2.1,
  windowSillM: 0.9,
  windowHeadM: 2.1,
  /** how much of the ceiling height stays above an opening's head when the room is low */
  headClearM: 0.1,
  rampGradient: 1 / 12,
};

export type PartKind = 'wall' | 'floor' | 'furniture' | 'stairs' | 'ramp';

/** A triangle mesh: xyz triples and triangles as index triples. */
export interface Mesh { positions: number[]; indices: number[] }

export interface Part extends Mesh {
  kind: PartKind;
  /** the plan object it stands for (wall id, obstacle index as "obstacle-N", zone id, "floor") */
  id: string;
  level: number;
}

export interface Opening3D {
  kind: 'door' | 'window';
  id: string;
  wallId: string;
  level: number;
  /** the opening's two ends on the wall's centre-line, plan metres */
  a: WorldPoint;
  b: WorldPoint;
  widthM: number;
  /** above the level's floor, m */
  sillM: number;
  headM: number;
  isExit: boolean;
}

export interface Level3D {
  name: string;
  elevationM: number;
  heightM: number;
  /** floor area of the building outline, m² (the same figure as the 2-D plan) */
  floorAreaM2: number;
}

export interface Model3D {
  parts: Part[];
  openings: Opening3D[];
  levels: Level3D[];
  /** bounding box, plan metres */
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
  /** which heights were not in the plan and were drawn at a default */
  assumed: { levelHeight: boolean; doorHeads: boolean; windowSills: boolean; windowHeads: boolean; furniture: boolean; stairsRise: boolean };
}

/** One level of a building: a plan and where it stands. */
export interface LevelInput { plan: Plan; elevationM?: number; name?: string }

/** Furniture height from its label: no height is recorded for furniture, so these are stated guesses. */
export function furnitureHeight(label: string | undefined, levelHeightM: number): number {
  const l = (label ?? '').toLowerCase();
  if (/pillar|column|pier|post/.test(l)) return levelHeightM;
  if (/cupboard|wardrobe|shel|book|cabinet|locker|rack|almirah|fridge/.test(l)) return 1.8;
  if (/stage|platform|dais/.test(l)) return 0.6;
  if (/counter|bar|reception|kiosk|stall/.test(l)) return 1.1;
  if (/bench|seat|sofa|chair/.test(l)) return 0.45;
  if (/bed/.test(l)) return 0.5;
  return 0.75; // a table or desk
}

// ---------------------------------------------------------------------------------------------------------------------

/** An upright box on the segment a-b (plan), `thick` wide across it, from z0 to z1. Six faces, outward winding. */
function wallBox(m: Mesh, a: WorldPoint, b: WorldPoint, thick: number, z0: number, z1: number): void {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6 || z1 - z0 < 1e-6) return;
  const nx = (-dy / len) * (thick / 2), ny = (dx / len) * (thick / 2);
  // four footprint corners, anticlockwise seen from above
  const c = [
    { x: a.x - nx, y: a.y - ny }, { x: b.x - nx, y: b.y - ny }, { x: b.x + nx, y: b.y + ny }, { x: a.x + nx, y: a.y + ny },
  ];
  prism(m, c, z0, z1);
}

/** A straight prism over a simple polygon footprint (either winding), from z0 to z1. */
export function prism(m: Mesh, footprint: WorldPolygon, z0: number, z1: number): void {
  const poly = anticlockwise(footprint);
  const n = poly.length;
  if (n < 3 || z1 - z0 < 1e-9) return;
  const tris = triangulate(poly);
  const base = m.positions.length / 3;
  for (const p of poly) m.positions.push(p.x, p.y, z0);
  for (const p of poly) m.positions.push(p.x, p.y, z1);
  for (let k = 0; k < tris.length; k += 3) {
    m.indices.push(base + tris[k]!, base + tris[k + 2]!, base + tris[k + 1]!); // bottom, facing down
    m.indices.push(base + n + tris[k]!, base + n + tris[k + 1]!, base + n + tris[k + 2]!); // top, facing up
  }
  // sides: their own vertices, so that each face is flat-shaded
  for (let i = 0; i < n; i++) {
    const p = poly[i]!, q = poly[(i + 1) % n]!;
    const s = m.positions.length / 3;
    m.positions.push(p.x, p.y, z0, q.x, q.y, z0, q.x, q.y, z1, p.x, p.y, z1);
    m.indices.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }
}

/** A flat polygon at height z, facing up. */
function slab(m: Mesh, poly: WorldPolygon, z: number): void {
  const p = anticlockwise(poly);
  const tris = triangulate(p);
  const base = m.positions.length / 3;
  for (const q of p) m.positions.push(q.x, q.y, z);
  for (const t of tris) m.indices.push(base + t);
}

/** A wedge over a footprint: its height rises from z0 to z1 along the direction (ux, uy) across the footprint. */
function wedge(m: Mesh, footprint: WorldPolygon, z0: number, z1: number, ux: number, uy: number): void {
  const poly = anticlockwise(footprint);
  const proj = poly.map((p) => p.x * ux + p.y * uy);
  const lo = Math.min(...proj), hi = Math.max(...proj);
  const zAt = (k: number) => z0 + ((proj[k]! - lo) / (hi - lo || 1)) * (z1 - z0);
  const n = poly.length;
  const tris = triangulate(poly);
  const base = m.positions.length / 3;
  for (const p of poly) m.positions.push(p.x, p.y, z0);
  for (let k = 0; k < n; k++) m.positions.push(poly[k]!.x, poly[k]!.y, zAt(k));
  for (let k = 0; k < tris.length; k += 3) {
    m.indices.push(base + tris[k]!, base + tris[k + 2]!, base + tris[k + 1]!);
    m.indices.push(base + n + tris[k]!, base + n + tris[k + 1]!, base + n + tris[k + 2]!);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const s = m.positions.length / 3;
    m.positions.push(poly[i]!.x, poly[i]!.y, z0, poly[j]!.x, poly[j]!.y, z0, poly[j]!.x, poly[j]!.y, zAt(j), poly[i]!.x, poly[i]!.y, zAt(i));
    m.indices.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }
}

function signedArea(poly: WorldPolygon): number {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += poly[j]!.x * poly[i]!.y - poly[i]!.x * poly[j]!.y;
  return s / 2;
}

function anticlockwise(poly: WorldPolygon): WorldPolygon {
  // drop a repeated closing point and points on top of each other
  const p: WorldPolygon = [];
  for (const q of poly) { const l = p[p.length - 1]; if (!l || Math.hypot(l.x - q.x, l.y - q.y) > 1e-9) p.push(q); }
  if (p.length > 1 && Math.hypot(p[0]!.x - p[p.length - 1]!.x, p[0]!.y - p[p.length - 1]!.y) < 1e-9) p.pop();
  return signedArea(p) < 0 ? [...p].reverse() : p;
}

/** Ear clipping of a simple anticlockwise polygon: index triples into it. Plans have tens of corners, so O(n²) is fine. */
export function triangulate(poly: WorldPolygon): number[] {
  const out: number[] = [];
  const idx = poly.map((_, k) => k);
  const cross = (o: WorldPoint, a: WorldPoint, b: WorldPoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const inTri = (p: WorldPoint, a: WorldPoint, b: WorldPoint, c: WorldPoint) => cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10_000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length]!, i1 = idx[k]!, i2 = idx[(k + 1) % idx.length]!;
      const a = poly[i0]!, b = poly[i1]!, c = poly[i2]!;
      const cr = cross(a, b, c);
      if (cr <= 1e-12) { if (Math.abs(cr) <= 1e-12) { idx.splice(k, 1); cut = true; break; } continue; } // reflex (or a straight run: drop it)
      let ear = true;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        if (inTri(poly[j]!, a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      out.push(i0, i1, i2);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) break; // not simple: give up on the rest rather than loop
  }
  if (idx.length === 3) out.push(idx[0]!, idx[1]!, idx[2]!);
  return out;
}

/** Area of a mesh's upward-facing triangles at height z (to check a slab against the 2-D area). */
export function upFacingArea(m: Mesh, z: number): number {
  let s = 0;
  for (let k = 0; k < m.indices.length; k += 3) {
    const [a, b, c] = [m.indices[k]!, m.indices[k + 1]!, m.indices[k + 2]!].map((i) => [m.positions[3 * i]!, m.positions[3 * i + 1]!, m.positions[3 * i + 2]!]);
    if (Math.abs(a![2]! - z) > 1e-9 || Math.abs(b![2]! - z) > 1e-9 || Math.abs(c![2]! - z) > 1e-9) continue;
    const cr = (b![0]! - a![0]!) * (c![1]! - a![1]!) - (b![1]! - a![1]!) * (c![0]! - a![0]!);
    if (cr > 0) s += cr / 2;
  }
  return s;
}

/** Volume enclosed by a closed mesh (divergence theorem); for checking walls with openings cut out. */
export function meshVolume(m: Mesh): number {
  let v = 0;
  for (let k = 0; k < m.indices.length; k += 3) {
    const i = m.indices[k]! * 3, j = m.indices[k + 1]! * 3, l = m.indices[k + 2]! * 3;
    const P = m.positions;
    v += (P[i]! * (P[j + 1]! * P[l + 2]! - P[j + 2]! * P[l + 1]!) - P[i + 1]! * (P[j]! * P[l + 2]! - P[j + 2]! * P[l]!) + P[i + 2]! * (P[j]! * P[l + 1]! - P[j + 1]! * P[l]!)) / 6;
  }
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------

/** Where an opening lies along a wall piece: [s0, s1] in metres from its start, or null if it is not on it. */
function along(seg: WallSegment, p: WorldPoint, q: WorldPoint): { s0: number; s1: number; off: number } | null {
  const dx = seg.b.x - seg.a.x, dy = seg.b.y - seg.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return null;
  const ux = dx / len, uy = dy / len;
  const sp = (p.x - seg.a.x) * ux + (p.y - seg.a.y) * uy, sq = (q.x - seg.a.x) * ux + (q.y - seg.a.y) * uy;
  const off = Math.max(Math.abs((p.x - seg.a.x) * uy - (p.y - seg.a.y) * ux), Math.abs((q.x - seg.a.x) * uy - (q.y - seg.a.y) * ux));
  const s0 = Math.max(0, Math.min(sp, sq)), s1 = Math.min(len, Math.max(sp, sq));
  if (s1 - s0 < 1e-6) return null;
  return { s0, s1, off };
}

/** Build the 3-D model of one or more levels. */
export function buildModel(input: Plan | LevelInput[]): Model3D {
  const levels: LevelInput[] = Array.isArray(input) ? input : [{ plan: input }];
  const parts: Part[] = [];
  const openings: Opening3D[] = [];
  const out: Level3D[] = [];
  const assumed: Model3D['assumed'] = { levelHeight: false, doorHeads: false, windowSills: false, windowHeads: false, furniture: false, stairsRise: false };
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };

  levels.forEach((L, li) => {
    const plan = L.plan;
    const z0 = L.elevationM ?? plan.container?.elevationM ?? 0;
    const H = plan.container?.heightM ?? DEFAULTS.levelHeightM;
    if (plan.container?.heightM === undefined) assumed.levelHeight = true;
    const doorHead = Math.min(DEFAULTS.doorHeadM, H - DEFAULTS.headClearM);
    out.push({ name: L.name ?? plan.container?.levelName ?? `Level ${li + 1}`, elevationM: z0, heightM: H, floorAreaM2: polygonArea(plan.buildingPerimeterWorld) });

    // floor
    if (plan.buildingPerimeterWorld.length >= 3) {
      const m: Mesh = { positions: [], indices: [] };
      slab(m, plan.buildingPerimeterWorld, z0);
      parts.push({ kind: 'floor', id: 'floor', level: li, ...m });
    }

    // openings, each placed on the wall piece it lies on
    const segs = plan.wallSegments ?? [];
    const cuts = new Map<number, { s0: number; s1: number; sill: number; head: number }[]>();
    const place = (kind: 'door' | 'window', id: string, wallId: string, a: WorldPoint, b: WorldPoint, widthM: number, sill: number, head: number, isExit: boolean) => {
      let best: { k: number; s0: number; s1: number; off: number } | null = null;
      segs.forEach((s, k) => {
        if (s.id !== wallId) return;
        const r = along(s, a, b);
        if (r && r.off < 0.5 && (!best || r.off < best.off)) best = { k, ...r };
      });
      if (best) {
        const b0 = best as { k: number; s0: number; s1: number };
        const list = cuts.get(b0.k) ?? [];
        list.push({ s0: b0.s0, s1: b0.s1, sill, head });
        cuts.set(b0.k, list);
      }
      openings.push({ kind, id, wallId, level: li, a, b, widthM, sillM: sill, headM: head, isExit });
    };
    for (const d of plan.doors) { assumed.doorHeads = true; place('door', d.id, d.wallId, d.startWorld, d.endWorld, d.widthM, 0, doorHead, d.isExit); }
    for (const w of plan.windows ?? []) {
      if (w.sillM === undefined) assumed.windowSills = true;
      assumed.windowHeads = true;
      const sill = Math.min(w.sillM ?? DEFAULTS.windowSillM, H - DEFAULTS.headClearM - 0.1);
      place('window', w.id, w.wallId, w.startWorld, w.endWorld, w.widthM, sill, Math.max(sill + 0.1, Math.min(DEFAULTS.windowHeadM, H - DEFAULTS.headClearM)), false);
    }

    // walls: one part per wall id (the pieces of a curved wall together), each piece a set of boxes round its openings
    const byId = new Map<string, Mesh>();
    segs.forEach((s, k) => {
      const m = byId.get(s.id) ?? { positions: [], indices: [] };
      byId.set(s.id, m);
      const t = s.thicknessM ?? SIM.wallThicknessM;
      const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
      if (len < 1e-6) return;
      const ux = (s.b.x - s.a.x) / len, uy = (s.b.y - s.a.y) / len;
      const at = (d: number): WorldPoint => ({ x: s.a.x + ux * d, y: s.a.y + uy * d });
      const list = [...(cuts.get(k) ?? [])].sort((p, q) => p.s0 - q.s0);
      // overlapping openings are merged into one hole spanning both
      const holes: { s0: number; s1: number; sill: number; head: number }[] = [];
      for (const h of list) {
        const last = holes[holes.length - 1];
        if (last && h.s0 <= last.s1) { last.s1 = Math.max(last.s1, h.s1); last.sill = Math.min(last.sill, h.sill); last.head = Math.max(last.head, h.head); } else holes.push({ ...h });
      }
      let pos = 0;
      for (const h of holes) {
        if (h.s0 > pos) wallBox(m, at(pos), at(h.s0), t, z0, z0 + H);
        if (h.sill > 0) wallBox(m, at(h.s0), at(h.s1), t, z0, z0 + h.sill);
        if (h.head < H) wallBox(m, at(h.s0), at(h.s1), t, z0 + h.head, z0 + H);
        pos = h.s1;
      }
      if (pos < len) wallBox(m, at(pos), at(len), t, z0, z0 + H);
    });
    for (const [id, m] of byId) if (m.indices.length) parts.push({ kind: 'wall', id, level: li, ...m });
    // a plan with no wall centre-lines (older camera plans): its wall polygons, extruded whole
    if (segs.length === 0) plan.wallsWorld.forEach((poly, k) => {
      const m: Mesh = { positions: [], indices: [] };
      prism(m, poly, z0, z0 + H);
      if (m.indices.length) parts.push({ kind: 'wall', id: `wall-${k}`, level: li, ...m });
    });

    // furniture
    plan.obstaclesWorld.forEach((poly, k) => {
      const m: Mesh = { positions: [], indices: [] };
      const known = plan.obstacleHeights?.[k];
      prism(m, poly, z0, z0 + (known ? Math.min(known, H) : furnitureHeight(plan.obstacleLabels?.[k], H)));
      if (!known) assumed.furniture = true;
      if (m.indices.length) parts.push({ kind: 'furniture', id: plan.obstacleIds?.[k] ?? `obstacle-${k}`, level: li, ...m });
    });

    // stairs and ramps rise along the longer side of their outline
    for (const z of plan.zones ?? []) {
      if (z.kind !== 'stairs' && z.kind !== 'ramp') continue;
      const xs = z.polygonWorld.map((p) => p.x), ys = z.polygonWorld.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs), d = Math.max(...ys) - Math.min(...ys);
      const run = Math.max(w, d);
      const rise = z.kind === 'stairs' ? H : Math.min(H, run * DEFAULTS.rampGradient);
      assumed.stairsRise = true;
      const m: Mesh = { positions: [], indices: [] };
      wedge(m, z.polygonWorld, z0, z0 + rise, w >= d ? 1 : 0, w >= d ? 0 : 1);
      parts.push({ kind: z.kind, id: z.id, level: li, ...m });
    }
  });

  for (const p of parts) for (let k = 0; k < p.positions.length; k += 3) {
    min.x = Math.min(min.x, p.positions[k]!); max.x = Math.max(max.x, p.positions[k]!);
    min.y = Math.min(min.y, p.positions[k + 1]!); max.y = Math.max(max.y, p.positions[k + 1]!);
    min.z = Math.min(min.z, p.positions[k + 2]!); max.z = Math.max(max.z, p.positions[k + 2]!);
  }
  if (!Number.isFinite(min.x)) { min.x = min.y = min.z = 0; max.x = max.y = max.z = 0; }
  return { parts, openings, levels: out, min, max, assumed };
}
