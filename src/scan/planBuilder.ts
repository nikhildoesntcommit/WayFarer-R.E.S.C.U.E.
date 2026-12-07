import { SEEDS } from '../constants';
import { deriveGeometry, emptyPlan, placeDoor, polygonToSegments, rebuildPlan, scalePlan } from '../draw/tools';
import { EvidenceFormatError, parseEvidence } from './room/evidenceFile';
import { reconstructRoom, RECONSTRUCTION_VERSION } from './room/reconstruct';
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
export function buildScannedPlan(scan: ScanResult, o: { doors: boolean[]; furniture: boolean; method: string; name?: string; sensor?: ScanInfo['sensor']; samples?: number; evidence?: string }): Plan {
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
    scanInfo: { ...scanInfoFromRoom(scan, { method: o.method, sensor: o.sensor, samples: o.samples, device: o.sensor === 'simulated' ? undefined : thisDevice() }), reconstruction: RECONSTRUCTION_VERSION },
    ...(o.evidence ? { scanEvidence: o.evidence } : {}),
  });
  return plan;
}

/**
 * SCAN-02. Draw a scanned room's walls again from its stored evidence with the current reconstruction. The walls,
 * doorways and furniture are replaced; everything marked on the plan since (people, exits' settings, hazards, names,
 * the scenario) is kept, and a tape calibration made after the scan is applied again. The caller makes it one undoable
 * step.
 */
export function reprocessScan(plan: Plan): { plan: Plan } | { problem: string } {
  if (!plan.scanEvidence || !plan.scanInfo) return { problem: 'This plan has no stored scan evidence to draw it again from.' };
  let scan: ScanResult;
  try {
    scan = reconstructRoom(parseEvidence(plan.scanEvidence), { squareUp: plan.scanInfo.squared ?? true });
  } catch (e) {
    return { problem: e instanceof EvidenceFormatError ? e.message : 'The stored scan evidence could not be read.' };
  }
  if (!scan.ok) return { problem: scan.problem ?? 'The stored scan evidence no longer gives a room.' };
  // doorways as the reconstruction finds them (the review's choices about doorways were not stored)
  let fresh = buildScannedPlan(scan, { doors: scan.openings.map(() => true), furniture: true, method: plan.scanInfo.method, sensor: plan.scanInfo.sensor, samples: plan.scanInfo.samples, evidence: plan.scanEvidence });
  const cal = plan.scanInfo.calibration;
  if (cal) fresh = scalePlan(fresh, cal.scale);
  const info: ScanInfo = {
    ...fresh.scanInfo!,
    capturedAt: plan.scanInfo.capturedAt,
    ...(plan.scanInfo.device ? { device: plan.scanInfo.device } : {}),
    ...(cal ? { calibration: cal, ...(fresh.scanInfo!.rmsM !== undefined ? { rmsM: fresh.scanInfo!.rmsM * cal.scale } : {}) } : {}),
    note: `Walls drawn again from the stored scan evidence with reconstruction version ${RECONSTRUCTION_VERSION} on ${new Date().toISOString().slice(0, 10)}.`,
  };
  return {
    plan: rebuildPlan({
      ...plan,
      wallSegments: fresh.wallSegments,
      buildingPerimeterWorld: fresh.buildingPerimeterWorld,
      doors: fresh.doors,
      obstaclesWorld: fresh.obstaclesWorld,
      obstacleLabels: fresh.obstacleLabels,
      obstacleIds: fresh.obstacleIds,
      scanInfo: info,
      updatedAt: Date.now(),
    }),
  };
}
