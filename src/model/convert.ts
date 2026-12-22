/**
 * Between the plan the app works on in memory (`Plan`, one level) and the project file (format version 3).
 * The file stores only what the user made; `projectToPlan` rebuilds everything derived.
 */
import { APP } from '../constants';
import { rebuildPlan } from '../draw/tools';
import type { GroupMix, Hazard, Plan, WorldPoint } from '../types';
import { deriveExits } from '../utils/exits';
import { polygonCentroid } from '../utils/geo';
import { FORMAT_NAME, FORMAT_VERSION, projectSchema, type FileHazard, type FileLevel, type ProjectFile } from './format';
import type { Desc } from './schema';

const pt = (p: WorldPoint) => ({ x: p.x, y: p.y });

/** Ids for obstacles that have none yet: stable for as long as the list is not reordered, and never clashing. */
export function obstacleIdsOf(plan: Pick<Plan, 'obstaclesWorld' | 'obstacleIds'>): string[] {
  const used = new Set<string>();
  const out: string[] = [];
  plan.obstaclesWorld.forEach((_, k) => {
    let id = plan.obstacleIds?.[k];
    if (!id || used.has(id)) {
      let n = k + 1;
      do { id = `obstacle-${n++}`; } while (used.has(id) || plan.obstacleIds?.includes(id));
    }
    used.add(id);
    out.push(id);
  });
  return out;
}

export function planToProject(plan: Plan): ProjectFile {
  const origin = plan.origin ?? (plan.source === 'draw' ? 'drawn' : 'scan');
  const ids = obstacleIdsOf(plan);
  const hazards: FileHazard[] = [];
  for (const h of plan.hazards) {
    if (h.kind === 'fire_origin') {
      const p = h.polygonWorld ?? [];
      if (p.length === 0) continue;
      hazards.push({ id: h.id, kind: h.kind, activeAtS: h.activeAtSeconds, at: pt(p.length === 1 ? p[0]! : polygonCentroid(p)) });
    } else if (h.kind === 'blocked_exit') {
      if (!h.doorId) continue;
      hazards.push({ id: h.id, kind: h.kind, activeAtS: h.activeAtSeconds, openingId: h.doorId });
    } else {
      if (!h.polygonWorld || h.polygonWorld.length < 3) continue;
      hazards.push({
        id: h.id, kind: h.kind, activeAtS: h.activeAtSeconds, polygon: h.polygonWorld.map(pt),
        ...(h.effect ? { effect: h.effect } : {}),
        ...(h.effect === 'slow' && h.speedFactor !== undefined ? { speedFactor: h.speedFactor } : {}),
        ...(h.effect === 'lethal' && h.lethalAfterS !== undefined ? { lethalAfterS: h.lethalAfterS } : {}),
      });
    }
  }
  const segs = plan.wallSegments ?? [];
  const c = plan.container;
  const level: FileLevel = {
    id: c?.levelId ?? 'level-1',
    name: c?.levelName ?? 'Ground floor',
    elevationM: c?.elevationM ?? 0,
    ...(c?.heightM !== undefined ? { heightM: c.heightM } : {}),
    origin,
    metresPerCell: plan.metresPerCell,
    // a drawn plan's outline is traced from its walls; anything else keeps the outline it was given
    outline: plan.source === 'draw' ? [] : plan.buildingPerimeterWorld.map(pt),
    walls: segs.map((s) => ({ id: s.id, a: pt(s.a), b: pt(s.b), ...(s.thicknessM ? { thicknessM: s.thicknessM } : {}), ...(s.kind && s.kind !== 'solid' ? { kind: s.kind } : {}), ...(s.curve ? { curve: { ...s.curve } } : {}) })),
    ...(segs.length === 0 && plan.wallsWorld.length > 0 ? { wallPolygons: plan.wallsWorld.filter((w) => w.length >= 3).map((w) => w.map(pt)) } : {}),
    openings: plan.doors.map((d) => ({
      id: d.id, wallId: d.wallId, a: pt(d.startWorld), b: pt(d.endWorld), widthM: d.widthM,
      ...(d.doorType !== undefined ? { doorType: d.doorType } : {}), ...(d.leaves !== undefined ? { leaves: d.leaves } : {}),
      ...(d.swing !== undefined ? { swing: d.swing } : {}), ...(d.lockedFromS !== undefined ? { lockedFromS: d.lockedFromS } : {}),
      ...(d.selfClosing !== undefined ? { selfClosing: d.selfClosing } : {}), ...(d.entrance !== undefined ? { entrance: d.entrance } : {}), ...(d.capacityBasis !== undefined ? { capacityBasis: d.capacityBasis } : {}),
      ...(d.capacityPps !== undefined ? { capacityPps: d.capacityPps } : {}), ...(d.capacitySource !== undefined ? { capacitySource: d.capacitySource } : {}),
    })),
    obstacles: plan.obstaclesWorld.map((o, k) => ({ id: ids[k]!, label: plan.obstacleLabels?.[k] ?? '', polygon: o.map(pt), ...(plan.obstacleHeights?.[k] ? { heightM: plan.obstacleHeights[k]! } : {}) })).filter((o) => o.polygon.length >= 3),
    slowZones: (plan.zones ?? []).filter((z) => z.polygonWorld.length >= 3).map((z) => ({ id: z.id, kind: z.kind, label: z.label, polygon: z.polygonWorld.map(pt), speedFactor: z.speedFactor })),
    ...((plan.annotations ?? []).length ? { annotations: plan.annotations!.map((n) => ({ id: n.id, kind: n.kind, a: pt(n.a), ...(n.b ? { b: pt(n.b) } : {}), ...(n.text !== undefined ? { text: n.text } : {}) })) } : {}),
    ...(plan.northDeg !== undefined ? { northDeg: plan.northDeg } : {}),
    ...((plan.rooms ?? []).length ? { rooms: plan.rooms!.map((r) => ({ id: r.id, label: r.label, at: pt(r.at), ...(r.use ? { use: r.use } : {}), ...(r.heightM !== undefined ? { heightM: r.heightM } : {}) })) } : {}),
    ...((plan.windows ?? []).length ? { windows: plan.windows!.map((w) => ({ id: w.id, wallId: w.wallId, a: pt(w.startWorld), b: pt(w.endWorld), widthM: w.widthM, ...(w.sillM !== undefined ? { sillM: w.sillM } : {}) })) } : {}),
    ...((plan.assemblyAreas ?? []).length ? { assemblyAreas: plan.assemblyAreas!.filter((a) => a.polygonWorld.length >= 3).map((a) => ({ id: a.id, label: a.label, polygon: a.polygonWorld.map(pt), ...(a.capacity !== undefined ? { capacity: a.capacity } : {}) })) } : {}),
    peopleAreas: plan.clusters.filter((a) => !a.hotspot && a.polygonWorld.length >= 3).map((a) => ({ id: a.id, label: a.label, polygon: a.polygonWorld.map(pt), people: Math.max(0, Math.round(a.people)), mix: { ...a.groupMix } })),
    hotspots: (plan.hotspots ?? []).map((h) => ({ id: h.id, label: h.label, at: pt(h.at), people: Math.max(0, Math.round(h.people)), radiusM: h.radiusM, mix: { ...h.groupMix } })),
    hazards,
    ...(plan.underlay ? { underlay: { ...plan.underlay } } : {}),
    ...(plan.moreUnderlays?.length ? { moreUnderlays: plan.moreUnderlays.map((u) => ({ ...u })) } : {}),
    ...(plan.scanInfo ? { scan: { ...plan.scanInfo } } : {}),
    ...(plan.scanEvidence ? { scanEvidence: plan.scanEvidence } : {}),
    ...(plan.extras?.level !== undefined ? { extras: plan.extras.level } : {}),
  };
  return {
    format: FORMAT_NAME,
    formatVersion: FORMAT_VERSION,
    app: { name: APP.name, version: APP.version },
    project: { id: plan.id, name: plan.name, createdAt: plan.createdAt, updatedAt: plan.updatedAt },
    buildings: [{ id: c?.buildingId ?? 'building-1', name: c?.buildingName ?? plan.name, levels: [level] }],
    scenario: {
      alarmTimeS: plan.alarmTimeSeconds,
      response: plan.response ?? 'typical',
      ...(plan.exitKnowledge ? { exitKnowledge: plan.exitKnowledge } : {}),
      ...(plan.maxTimeS ? { maxTimeS: plan.maxTimeS } : {}),
      ...(plan.targetTimeS ? { targetTimeS: plan.targetTimeS } : {}),
      ...(plan.targetTimeS && plan.targetSource ? { targetSource: plan.targetSource } : {}),
      masterSeed: plan.masterSeed >>> 0,
      exitAssignment: { ...(plan.clusterExitAssignment ?? {}) },
    },
    ...(plan.extras?.project !== undefined ? { extras: plan.extras.project } : {}),
  };
}

const mixOf = (m: GroupMix): GroupMix => ({ adult: m.adult, child: m.child, elderly: m.elderly, wheelchair: m.wheelchair });

/** A validated project file -> the working plan, with everything derived rebuilt. `notes` lists what was set aside. */
export function projectToPlan(file: ProjectFile, notes: string[] = []): Plan {
  const b = file.buildings[0]!;
  const l = b.levels[0]!;
  const source: Plan['source'] = l.origin === 'drawn' || l.origin === 'imported' ? 'draw' : 'camera';
  const openingIds = new Set(l.openings.map((o) => o.id));
  const hazards: Hazard[] = [];
  for (const h of l.hazards) {
    if (h.kind === 'fire_origin') {
      if (!h.at) { notes.push(`A fire (${h.id}) had no position and was left out.`); continue; }
      hazards.push({ id: h.id, kind: h.kind, activeAtSeconds: h.activeAtS, polygonWorld: [pt(h.at)] });
    } else if (h.kind === 'blocked_exit') {
      if (!h.openingId || !openingIds.has(h.openingId)) { notes.push(`A blocked exit (${h.id}) pointed at a door that is not in the file and was left out.`); continue; }
      hazards.push({ id: h.id, kind: h.kind, activeAtSeconds: h.activeAtS, doorId: h.openingId });
    } else {
      if (!h.polygon) { notes.push(`A hazard zone (${h.id}) had no outline and was left out.`); continue; }
      hazards.push({
        id: h.id, kind: h.kind, activeAtSeconds: h.activeAtS, polygonWorld: h.polygon.map(pt),
        ...(h.effect ? { effect: h.effect } : {}),
        ...(h.speedFactor !== undefined ? { speedFactor: h.speedFactor } : {}),
        ...(h.lethalAfterS !== undefined ? { lethalAfterS: h.lethalAfterS } : {}),
      });
    }
  }
  const sources = new Set([...l.peopleAreas.map((a) => a.id), ...l.hotspots.map((h) => h.id)]);
  const assign: Record<string, string> = {};
  for (const [k, v] of Object.entries(file.scenario.exitAssignment)) {
    if (sources.has(k) && openingIds.has(v)) assign[k] = v;
    else notes.push(`An exit assignment (${k}) pointed at something that is not in the file and was left out.`);
  }
  const plan: Plan = {
    version: 3,
    id: file.project.id,
    name: file.project.name,
    source,
    origin: l.origin,
    metresPerCell: l.metresPerCell ?? 0.25,
    buildingPerimeterWorld: l.outline.map(pt),
    wallsWorld: (l.wallPolygons ?? []).map((w) => w.map(pt)),
    obstaclesWorld: l.obstacles.map((o) => o.polygon.map(pt)),
    obstacleLabels: l.obstacles.map((o) => o.label),
    obstacleIds: l.obstacles.map((o) => o.id),
    ...(l.obstacles.some((o) => o.heightM !== undefined) ? { obstacleHeights: l.obstacles.map((o) => o.heightM ?? null) } : {}),
    doors: l.openings.map((o) => ({
      id: o.id, wallId: o.wallId, startWorld: pt(o.a), endWorld: pt(o.b), widthM: o.widthM, isExit: false,
      ...(o.doorType !== undefined ? { doorType: o.doorType } : {}), ...(o.leaves !== undefined ? { leaves: o.leaves } : {}),
      ...(o.swing !== undefined ? { swing: o.swing } : {}), ...(o.lockedFromS !== undefined ? { lockedFromS: o.lockedFromS } : {}),
      ...(o.selfClosing !== undefined ? { selfClosing: o.selfClosing } : {}), ...(o.entrance !== undefined ? { entrance: o.entrance } : {}), ...(o.capacityBasis !== undefined ? { capacityBasis: o.capacityBasis } : {}),
      ...(o.capacityPps !== undefined ? { capacityPps: o.capacityPps } : {}), ...(o.capacitySource !== undefined ? { capacitySource: o.capacitySource } : {}),
    })),
    clusters: l.peopleAreas.map((a) => ({ id: a.id, label: a.label, polygonWorld: a.polygon.map(pt), people: a.people, groupMix: mixOf(a.mix) })),
    hotspots: l.hotspots.map((h) => ({ id: h.id, label: h.label, at: pt(h.at), people: h.people, radiusM: h.radiusM, groupMix: mixOf(h.mix) })),
    hazards,
    alarmTimeSeconds: file.scenario.alarmTimeS,
    masterSeed: file.scenario.masterSeed,
    createdAt: file.project.createdAt,
    updatedAt: file.project.updatedAt,
    wallSegments: l.walls.map((w) => ({ id: w.id, a: pt(w.a), b: pt(w.b), ...(w.thicknessM ? { thicknessM: w.thicknessM } : {}), ...(w.kind && w.kind !== 'solid' ? { kind: w.kind } : {}), ...(w.curve ? { curve: { ...w.curve } } : {}) })),
    clusterExitAssignment: assign,
    zones: l.slowZones.map((z) => ({ id: z.id, kind: z.kind, label: z.label, polygonWorld: z.polygon.map(pt), speedFactor: z.speedFactor })),
    ...(l.annotations?.length ? { annotations: l.annotations.map((n) => ({ id: n.id, kind: n.kind, a: pt(n.a), ...(n.b ? { b: pt(n.b) } : {}), ...(n.text !== undefined ? { text: n.text } : {}) })) } : {}),
    ...(l.northDeg !== undefined ? { northDeg: l.northDeg } : {}),
    ...(l.rooms?.length ? { rooms: l.rooms.map((r) => ({ id: r.id, label: r.label, at: pt(r.at), ...(r.use ? { use: r.use } : {}), ...(r.heightM !== undefined ? { heightM: r.heightM } : {}) })) } : {}),
    ...(l.windows?.length ? { windows: l.windows.map((w) => ({ id: w.id, wallId: w.wallId, startWorld: pt(w.a), endWorld: pt(w.b), widthM: w.widthM, ...(w.sillM !== undefined ? { sillM: w.sillM } : {}) })) } : {}),
    ...(l.assemblyAreas?.length ? { assemblyAreas: l.assemblyAreas.map((a) => ({ id: a.id, label: a.label, polygonWorld: a.polygon.map(pt), ...(a.capacity !== undefined ? { capacity: a.capacity } : {}) })) } : {}),
    response: file.scenario.response,
    ...(file.scenario.exitKnowledge ? { exitKnowledge: file.scenario.exitKnowledge } : {}),
    ...(file.scenario.maxTimeS !== undefined ? { maxTimeS: file.scenario.maxTimeS } : {}),
    ...(file.scenario.targetTimeS !== undefined ? { targetTimeS: file.scenario.targetTimeS } : {}),
    ...(file.scenario.targetSource !== undefined ? { targetSource: file.scenario.targetSource } : {}),
    ...(l.underlay ? { underlay: { ...l.underlay } } : {}),
    ...(l.moreUnderlays?.length ? { moreUnderlays: l.moreUnderlays.map((u) => ({ ...u })) } : {}),
    ...(l.scan ? { scanInfo: { ...l.scan } } : {}),
    ...(l.scanEvidence ? { scanEvidence: l.scanEvidence } : {}),
    container: { buildingId: b.id, buildingName: b.name, levelId: l.id, levelName: l.name, elevationM: l.elevationM, ...(l.heightM !== undefined ? { heightM: l.heightM } : {}) },
    ...(file.extras !== undefined || l.extras !== undefined ? { extras: { project: file.extras, level: l.extras } } : {}),
  };
  // a version-1 plan with wall polygons but no centre-lines has nothing to rebuild from: only its exits are re-derived
  return plan.wallSegments!.length === 0 && plan.wallsWorld.length > 0 ? deriveExits(plan) : rebuildPlan(plan);
}

/**
 * The file as text, always the same bytes for the same content: keys in the order the format lists them, named
 * collections sorted, numbers rounded to a thousandth of a millimetre.
 */
export function serializeProject(file: ProjectFile): string {
  const canon = (d: Desc, v: unknown): unknown => {
    if (v === undefined || v === null) return undefined;
    switch (d.t) {
      case 'num': {
        // a whole number (a time in milliseconds) is kept as it is: multiplying 1.8e12 by a million passes 2^53, and
        // rounding there moved a scan's time by a fraction of a millisecond. Past 1e9 a double holds no finer digits anyway.
        const x = v as number;
        return Number.isInteger(x) || Math.abs(x) >= 1e9 ? x : Math.round(x * 1e6) / 1e6;
      }
      case 'arr': return (v as unknown[]).map((x) => canon(d.item, x));
      case 'map': return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon(d.value, (v as Record<string, unknown>)[k])]));
      case 'obj': {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(d.fields)) {
          const c = canon(d.fields[k]!, (v as Record<string, unknown>)[k]);
          if (c !== undefined) out[k] = c;
        }
        return out;
      }
      default: return v;
    }
  };
  return `${JSON.stringify(canon(projectSchema, file), null, 1)}\n`;
}
