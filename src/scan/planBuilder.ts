import { SEEDS, SIM } from '../constants';
import { deriveGeometry, emptyPlan, placeDoor, polygonToSegments, rebuildPlan, scalePlan } from '../draw/tools';
import { EvidenceFormatError, parseEvidence } from './room/evidenceFile';
import { reconstructRoom, RECONSTRUCTION_VERSION } from './room/reconstruct';
import type { ScanResult } from './room/reconstruct';
import type { Plan, ScanInfo, WorldPoint, WorldPolygon } from '../types';
import { scanInfoFromRoom, thisDevice } from './scanInfo';
import { polygonArea } from '../utils/geo';
import { redrawFromCapture } from './roomplan/convert';
import { hasCaptureEvidence } from './roomplan/measured';

/**
 * The outline moved outwards by `d` metres, each wall parallel to itself, corners mitred (a corner sharper than about
 * 30 degrees is capped so that it cannot shoot off). Works for either winding.
 */
export function offsetOutline(corners: WorldPolygon, d: number): WorldPolygon {
  const n = corners.length;
  if (n < 3 || d === 0) return corners.map((p) => ({ ...p }));
  let twice = 0;
  for (let i = 0; i < n; i++) { const p = corners[i]!; const q = corners[(i + 1) % n]!; twice += p.x * q.y - q.x * p.y; }
  const sign = twice >= 0 ? 1 : -1; // counter-clockwise: outward is to the right of each edge
  const normal = (a: WorldPoint, b: WorldPoint) => { const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (sign * (b.y - a.y)) / L, y: (sign * -(b.x - a.x)) / L }; };
  return corners.map((p, i) => {
    const prev = corners[(i - 1 + n) % n]!;
    const next = corners[(i + 1) % n]!;
    const n1 = normal(prev, p);
    const n2 = normal(p, next);
    const bx = n1.x + n2.x;
    const by = n1.y + n2.y;
    const dot = bx * n1.x + by * n1.y; // = 1 + cos(turn)
    const k = dot > 0.27 ? d / dot : d / 0.27;
    return { x: p.x + bx * k, y: p.y + by * k };
  });
}

/**
 * Measured room outline -> plan. The corners are where the room's INNER wall faces meet (every capture method measures
 * the surfaces it sees, and a typed size is the size of the room), so each wall's centre line is drawn half a wall
 * thickness outside them: the floor people walk on is the room that was measured. Doors and exits are placed on the
 * marking screen.
 */
export function buildCameraPlan(corners: WorldPolygon, name = 'Scanned room', scanInfo?: ScanInfo): Plan {
  const base = emptyPlan(name, 'camera');
  const centre = offsetOutline(corners, SIM.wallThicknessM / 2);
  const withWalls: Plan = { ...base, wallSegments: polygonToSegments(centre), masterSeed: SEEDS.master, ...(scanInfo ? { scanInfo: { ...scanInfo, measuredFace: 'inner' as const } } : {}) };
  return deriveGeometry(withWalls, { fallback: offsetOutline(corners, SIM.wallThicknessM) });
}

/**
 * A measured plan rescaled after a tape check: the measured room (the walls' inner faces) is scaled and the walls are
 * drawn round it again, so the room comes out at the measured size whatever the wall thickness. Everything marked on
 * the plan is scaled with it.
 */
export function scaleMeasuredPlan(plan: Plan, factor: number): Plan {
  const segs = plan.wallSegments ?? [];
  const scaled = scalePlan(plan, factor);
  if (segs.length < 3 || centredOnMeasured(plan)) return scaled;
  const t = segs[0]!.thicknessM ?? SIM.wallThicknessM;
  const centre = offsetOutline(innerOutline(plan).map((p) => ({ x: p.x * factor, y: p.y * factor })), t / 2);
  return deriveGeometry({ ...scaled, wallSegments: segs.map((s, i) => ({ ...s, a: centre[i]!, b: centre[(i + 1) % centre.length]! })) });
}

/**
 * The room as measured: the inner faces of a measured plan's walls (the inverse of `buildCameraPlan`). A plan saved by
 * a version that centred the walls on the measured outline gives the centre lines, which is what was measured then.
 */
export function innerOutline(plan: Plan): WorldPolygon {
  const segs = plan.wallSegments ?? [];
  const t = segs[0]?.thicknessM ?? SIM.wallThicknessM;
  const centres = segs.map((s) => s.a);
  return centredOnMeasured(plan) ? centres : offsetOutline(centres, -t / 2);
}

/** A scanned plan saved before version 4.5.0: its walls are centred on the measured outline. */
const centredOnMeasured = (plan: Plan): boolean => !!plan.scanInfo && plan.scanInfo.measuredFace !== 'inner';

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
    scanInfo: { ...scanInfoFromRoom(scan, { method: o.method, sensor: o.sensor, samples: o.samples, device: o.sensor === 'simulated' ? undefined : thisDevice() }), reconstruction: RECONSTRUCTION_VERSION, measuredFace: 'inner' },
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
  if (hasCaptureEvidence(plan)) return redrawFromCapture(plan);
  let scan: ScanResult;
  try {
    scan = reconstructRoom(parseEvidence(plan.scanEvidence), { squareUp: plan.scanInfo.squared ?? true });
  } catch (e) {
    return { problem: e instanceof EvidenceFormatError ? e.message : 'The stored scan evidence could not be read.' };
  }
  if (!scan.ok) return { problem: scan.problem ?? 'The stored scan evidence no longer gives a room.' };
  // a tape calibration scales the measured room (its inner faces), not the wall centre lines
  const cal = plan.scanInfo.calibration;
  if (cal) {
    const k = cal.scale;
    const sp = (p: WorldPoint): WorldPoint => ({ x: p.x * k, y: p.y * k });
    scan = { ...scan, polygon: scan.polygon.map(sp), openings: scan.openings.map((o) => ({ ...o, a: sp(o.a), b: sp(o.b), widthM: o.widthM * k })), obstacles: scan.obstacles.map((b) => b.map(sp)) };
  }
  // doorways as the reconstruction finds them (the review's choices about doorways were not stored)
  const fresh = buildScannedPlan(scan, { doors: scan.openings.map(() => true), furniture: true, method: plan.scanInfo.method, sensor: plan.scanInfo.sensor, samples: plan.scanInfo.samples, evidence: plan.scanEvidence });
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
      obstacleHeights: undefined,
      scanInfo: info,
      updatedAt: Date.now(),
    }),
  };
}
