import { SEEDS } from '../constants';
import { deriveGeometry, emptyPlan, placeDoor, polygonToSegments, rebuildPlan } from '../draw/tools';
import type { ScanResult } from './room/reconstruct';
import type { Plan, ScanInfo, WorldPoint, WorldPolygon } from '../types';
import { scanInfoFromRoom, thisDevice } from './scanInfo';
import { polygonArea } from '../utils/geo';

/** Scan result -> plan. Every polygon edge is a wall; doors/exits are placed on the marking screen. */
export function buildCameraPlan(corners: WorldPolygon, name = 'Scanned room', scanInfo?: ScanInfo): Plan {
  const base = emptyPlan(name, 'camera');
  const withWalls: Plan = { ...base, wallSegments: polygonToSegments(corners), masterSeed: SEEDS.master, ...(scanInfo ? { scanInfo } : {}) };
  return deriveGeometry(withWalls, { perimeter: corners });
}

export function scanArea(corners: WorldPolygon): number {
  return corners.length >= 3 ? polygonArea(corners) : 0;
}

/**
 * Room scan -> plan (V4). The room is turned so that its main direction lies along the screen and moved so that its
 * lower-left corner is at the origin; every wall of the outline becomes a wall, each accepted doorway a door, each
 * accepted piece of furniture an obstacle. The plan then goes to the ordinary editor, where anything can be corrected.
 */
export function buildScannedPlan(scan: ScanResult, o: { doors: boolean[]; furniture: boolean; method: string; name?: string; sensor?: ScanInfo['sensor']; samples?: number }): Plan {
  const a = (-scan.quality.angleDeg * Math.PI) / 180;
  const rot = (p: WorldPoint): WorldPoint => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });
  const turned = scan.polygon.map(rot);
  const minX = Math.min(...turned.map((p) => p.x));
  const minY = Math.min(...turned.map((p) => p.y));
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const tf = (p: WorldPoint): WorldPoint => { const q = rot(p); return { x: r3(q.x - minX), y: r3(q.y - minY) }; };
  const corners = scan.polygon.map(tf);
  let plan = buildCameraPlan(corners, o.name ?? 'Scanned room');
  const doors = [...plan.doors];
  scan.openings.forEach((op, i) => {
    if (o.doors[i] === false) return;
    const mid = tf({ x: (op.a.x + op.b.x) / 2, y: (op.a.y + op.b.y) / 2 });
    const d = placeDoor(plan, `wall-${op.edge}`, mid, op.widthM);
    if (d) doors.push(d);
  });
  const obstacles = o.furniture ? scan.obstacles.map((b) => b.map(tf)) : [];
  plan = rebuildPlan({
    ...plan,
    doors,
    obstaclesWorld: obstacles,
    obstacleLabels: obstacles.map(() => 'Scanned'),
    obstacleIds: obstacles.map((_, k) => `scan-obstacle-${k + 1}`),
    scanInfo: scanInfoFromRoom(scan, { method: o.method, sensor: o.sensor, samples: o.samples, device: o.sensor === 'simulated' ? undefined : thisDevice() }),
  });
  return plan;
}
