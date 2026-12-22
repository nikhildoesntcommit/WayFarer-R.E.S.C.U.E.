/**
 * Every way a plan gets into the app goes through here (MODEL-02, MODEL-03): a file the user opens, a plan restored from
 * the device's storage, a shared file. Whatever its age, it is turned into a format-version-3 project, validated strictly,
 * and only then becomes a working plan.
 *
 *   version 1  areas were called zones, exits were ticked by hand, no hotspots
 *   version 2  hotspots, exits from geometry; V4 wrote "2" but added slow zones, response, furniture labels, a traced
 *              picture and scan details without changing the number
 *   version 3  the validated model; a file is a project (format.ts), a stored plan is the working shape
 */
import { normaliseMix } from '../draw/tools';
import type { GroupMix, Plan } from '../types';
import { planToProject, projectToPlan, serializeProject } from './convert';
import { FORMAT_NAME, FORMAT_VERSION, LIMITS, projectSchema, type ProjectFile } from './format';
import { validate } from './schema';

export class PlanFormatError extends Error {
  readonly problems: string[];
  constructor(message: string, problems: string[] = []) {
    super(message);
    this.name = 'PlanFormatError';
    this.problems = problems;
  }
}

export interface Loaded {
  plan: Plan;
  /** things the user should know: what was converted, what was left out */
  notes: string[];
  /** the version the data was in before it was loaded */
  from: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const text = (v: unknown, fallback: string, max: number): string => (typeof v === 'string' ? v.slice(0, max) : fallback);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

/**
 * A plan in the working shape of any version -> the shape `planToProject` expects. This is the lenient half of loading
 * an old plan: missing lists become empty, old names are mapped, ids are made safe. It does not judge the values; the
 * strict validation that follows does.
 */
const DOOR_KEYS = ['doorType', 'leaves', 'swing', 'lockedFromS', 'selfClosing', 'entrance', 'capacityBasis', 'capacityPps', 'capacitySource'] as const;

function legacyPlan(raw: Record<string, unknown>, notes: string[]): Plan {
  const version = fin(raw.version, 0);
  let renamed = 0;
  const seen = new Set<string>();
  const safeId = (v: unknown, prefix: string): string => {
    let id = typeof v === 'string' && SAFE_ID.test(v) ? v : '';
    if (!id || seen.has(id)) {
      let n = 1;
      do { id = `${prefix}-${n++}`; } while (seen.has(id));
      if (v !== undefined) renamed++;
    }
    seen.add(id);
    return id;
  };
  const point = (v: unknown) => (isObj(v) ? { x: v.x as number, y: v.y as number } : { x: NaN, y: NaN });
  const poly = (v: unknown) => list(v).map(point);
  const mix = (v: unknown): GroupMix => {
    const m = isObj(v) ? v : {};
    return normaliseMix({ adult: Math.max(0, fin(m.adult, 0)), child: Math.max(0, fin(m.child, 0)), elderly: Math.max(0, fin(m.elderly, 0)), wheelchair: Math.max(0, fin(m.wheelchair, 0)) });
  };
  // ids are remapped consistently, so references between objects survive
  const idMap = new Map<string, string>();
  const mapped = (v: unknown, prefix: string): string => {
    const id = safeId(v, prefix);
    if (typeof v === 'string') idMap.set(v, id);
    return id;
  };
  const wallSegments = list(raw.wallSegments).filter(isObj).map((s) => ({ id: mapped(s.id, 'wall'), a: point(s.a), b: point(s.b) }));
  const doors = list(raw.doors).filter(isObj).map((d) => ({
    id: mapped(d.id, 'door'), wallId: idMap.get(String(d.wallId)) ?? safeId(undefined, 'wall-missing'),
    startWorld: point(d.startWorld), endWorld: point(d.endWorld), widthM: d.widthM as number, isExit: false,
    // ENG-12 properties are carried as they are; the schema checks them on the way through (fromProject)
    ...Object.fromEntries(DOOR_KEYS.filter((k) => d[k] !== undefined).map((k) => [k, d[k]])),
  }));
  // version 1 called people areas "zones"
  const areasRaw = list(raw.clusters).length > 0 ? list(raw.clusters) : list(raw.zonesV1 ?? (version <= 1 ? raw.zones : []));
  const clusters = areasRaw.filter(isObj).filter((c) => !c.hotspot).map((c) => ({
    id: mapped(c.id, 'area'), label: text(c.label, 'Area', LIMITS.label), polygonWorld: poly(c.polygonWorld), people: Math.round(fin(c.people, 0)), groupMix: mix(c.groupMix),
  }));
  const hotspots = list(raw.hotspots).filter(isObj).map((h) => ({
    id: mapped(h.id, 'hotspot'), label: text(h.label, 'Hotspot', LIMITS.label), at: point(h.at), people: Math.round(fin(h.people, 0)), radiusM: h.radiusM as number, groupMix: mix(h.groupMix),
  }));
  const hazards = list(raw.hazards).filter(isObj).map((h) => ({
    id: mapped(h.id, 'haz'), kind: h.kind as Plan['hazards'][number]['kind'], activeAtSeconds: h.activeAtSeconds as number,
    ...(Array.isArray(h.polygonWorld) ? { polygonWorld: poly(h.polygonWorld) } : {}),
    ...(typeof h.doorId === 'string' ? { doorId: idMap.get(h.doorId) ?? h.doorId } : {}),
    ...(h.effect !== undefined ? { effect: h.effect as 'closed' | 'slow' | 'lethal' } : {}),
    ...(h.speedFactor !== undefined ? { speedFactor: h.speedFactor as number } : {}),
    ...(h.lethalAfterS !== undefined ? { lethalAfterS: h.lethalAfterS as number } : {}),
  }));
  // slow zones only exist from V4 on (in a version-1 plan `zones` meant people areas, handled above)
  const zones = version >= 2 ? list(raw.zones).filter(isObj).map((z) => ({
    id: mapped(z.id, 'slow'), kind: z.kind as 'stairs', label: text(z.label, 'Slow floor', LIMITS.label), polygonWorld: poly(z.polygonWorld), speedFactor: z.speedFactor as number,
  })) : [];
  const assign: Record<string, string> = {};
  if (isObj(raw.clusterExitAssignment)) {
    for (const [k, v] of Object.entries(raw.clusterExitAssignment)) {
      const a = idMap.get(k);
      const e = typeof v === 'string' ? idMap.get(v) : undefined;
      if (a && e) assign[a] = e;
    }
  }
  const obstaclesWorld = list(raw.obstaclesWorld).map(poly);
  if (renamed > 0) notes.push(`${renamed} object(s) had identifiers this version does not accept and were given new ones.`);
  const source = raw.source === 'draw' ? 'draw' : 'camera';
  const now = Date.now();
  const response = raw.response === 'immediate' || raw.response === 'drilled' || raw.response === 'slow' || raw.response === 'asleep' ? raw.response : 'typical';
  return {
    version: 3,
    id: typeof raw.id === 'string' && SAFE_ID.test(raw.id) ? raw.id : `plan-${now.toString(36)}`,
    name: text(raw.name, 'Untitled plan', LIMITS.name),
    source,
    ...(typeof raw.origin === 'string' ? { origin: raw.origin as Plan['origin'] } : {}),
    metresPerCell: fin(raw.metresPerCell, 0.25),
    buildingPerimeterWorld: poly(raw.buildingPerimeterWorld),
    wallsWorld: list(raw.wallsWorld).map(poly),
    obstaclesWorld,
    obstacleLabels: obstaclesWorld.map((_, k) => text(list(raw.obstacleLabels)[k], '', LIMITS.label)),
    ...(Array.isArray(raw.obstacleIds) ? { obstacleIds: obstaclesWorld.map((_, k) => safeId(list(raw.obstacleIds)[k], 'obstacle')) } : {}),
    ...(Array.isArray(raw.obstacleHeights) ? { obstacleHeights: obstaclesWorld.map((_, k) => { const h = list(raw.obstacleHeights)[k]; return typeof h === 'number' && h > 0 ? h : null; }) } : {}),
    doors,
    clusters,
    hotspots,
    hazards,
    alarmTimeSeconds: fin(raw.alarmTimeSeconds, 0),
    masterSeed: fin(raw.masterSeed, 42) >>> 0,
    createdAt: fin(raw.createdAt, now),
    updatedAt: fin(raw.updatedAt, now),
    wallSegments,
    clusterExitAssignment: assign,
    zones,
    response,
    ...(raw.exitKnowledge === 'all' || raw.exitKnowledge === 'regular' || raw.exitKnowledge === 'visitors' ? { exitKnowledge: raw.exitKnowledge } : {}),
    ...(typeof raw.maxTimeS === 'number' && raw.maxTimeS > 0 ? { maxTimeS: raw.maxTimeS } : {}),
    ...(typeof raw.targetTimeS === 'number' && raw.targetTimeS > 0 ? { targetTimeS: raw.targetTimeS } : {}),
    ...(typeof raw.targetSource === 'string' ? { targetSource: text(raw.targetSource, '', LIMITS.label) } : {}),
    ...(Array.isArray(raw.assemblyAreas) ? {
      assemblyAreas: list(raw.assemblyAreas).filter(isObj).map((a) => ({
        id: mapped(a.id, 'assembly'), label: text(a.label, 'Assembly point', LIMITS.label), polygonWorld: poly(a.polygonWorld),
        ...(typeof a.capacity === 'number' ? { capacity: a.capacity } : {}),
      })),
    } : {}),
    ...(isObj(raw.underlay) ? { underlay: raw.underlay as unknown as Plan['underlay'] } : {}),
    ...(Array.isArray(raw.moreUnderlays) ? { moreUnderlays: raw.moreUnderlays as unknown as Plan['moreUnderlays'] } : {}),
    ...(isObj(raw.scanInfo) ? { scanInfo: raw.scanInfo as unknown as Plan['scanInfo'] } : {}),
    ...(typeof raw.scanEvidence === 'string' ? { scanEvidence: raw.scanEvidence } : {}),
    ...(isObj(raw.container) ? { container: raw.container as unknown as Plan['container'] } : {}),
    ...(isObj(raw.extras) ? { extras: raw.extras as Plan['extras'] } : {}),
  };
}

/** Checks the schema cannot express: every id unique, every hazard has what its kind needs. */
function crossCheck(file: ProjectFile): string[] {
  const problems: string[] = [];
  const l = file.buildings[0]!.levels[0]!;
  const seen = new Set<string>();
  const dup = (id: string, where: string) => { if (seen.has(id)) problems.push(`${where}: the id "${id}" is used more than once`); seen.add(id); };
  l.walls.forEach((w, i) => dup(w.id, `walls[${i}]`));
  l.openings.forEach((o, i) => dup(o.id, `openings[${i}]`));
  l.obstacles.forEach((o, i) => dup(o.id, `obstacles[${i}]`));
  l.slowZones.forEach((z, i) => dup(z.id, `slowZones[${i}]`));
  l.peopleAreas.forEach((a, i) => dup(a.id, `peopleAreas[${i}]`));
  l.hotspots.forEach((h, i) => dup(h.id, `hotspots[${i}]`));
  l.hazards.forEach((h, i) => {
    dup(h.id, `hazards[${i}]`);
    if (h.kind === 'fire_origin' && !h.at) problems.push(`hazards[${i}]: a fire needs a position ("at")`);
    if (h.kind === 'no_go_zone' && !h.polygon) problems.push(`hazards[${i}]: a hazard zone needs an outline ("polygon")`);
    if (h.kind === 'blocked_exit' && !h.openingId) problems.push(`hazards[${i}]: a blocked exit needs the door it blocks ("openingId")`);
  });
  return problems.slice(0, 20);
}

function fromProject(raw: unknown, notes: string[]): Plan {
  const v = validate<ProjectFile>(projectSchema, raw);
  if (!v.ok || !v.value) throw new PlanFormatError('This file is not a valid WayFarer project.', v.errors);
  const problems = crossCheck(v.value);
  if (problems.length > 0) throw new PlanFormatError('This file is not a valid WayFarer project.', problems);
  if (v.dropped > 0) notes.push(`${v.dropped} field(s) that this version does not know were ignored.`);
  return projectToPlan(v.value, notes);
}

/** Anything that claims to be a plan -> a validated working plan. Throws PlanFormatError with the reasons if it is not one. */
export function loadPlan(raw: unknown): Loaded {
  const notes: string[] = [];
  if (!isObj(raw)) throw new PlanFormatError('This is not a WayFarer plan file.');
  if (raw.format === FORMAT_NAME) {
    const fv = fin(raw.formatVersion, 0);
    if (fv > FORMAT_VERSION) throw new PlanFormatError(`This file was made by a newer version of the app (format ${fv}); this version reads up to format ${FORMAT_VERSION}. Update the app to open it.`);
    if (fv !== FORMAT_VERSION) throw new PlanFormatError(`This file says it is format ${fv}, which this app has never written.`);
    return { plan: fromProject(raw, notes), notes, from: FORMAT_VERSION };
  }
  // a bare plan: what versions 1 and 2 saved, and what the app keeps in the device's storage
  const version = fin(raw.version, 0);
  if (![1, 2, 3].includes(version) || !Array.isArray(raw.doors)) {
    throw new PlanFormatError('This is not a WayFarer plan file (expected a plan with walls, doors and people areas).');
  }
  if (version < 3) notes.push(`Converted from plan version ${version}. Final exits were worked out again from where the doors are.`);
  return { plan: fromProject(planToProject(legacyPlan(raw, notes)), notes), notes, from: version };
}

/** A plan file's text -> a plan. Size is checked before parsing. */
export function parsePlanFile(textIn: string): Loaded {
  if (textIn.length > LIMITS.fileBytes) throw new PlanFormatError(`This file is larger than ${Math.round(LIMITS.fileBytes / 1024 / 1024)} MB, the most a plan file may be.`);
  let raw: unknown;
  try {
    raw = JSON.parse(textIn);
  } catch {
    throw new PlanFormatError('This file is not readable as a plan (it is not valid JSON).');
  }
  return loadPlan(raw);
}

/** A plan as the text of a project file. */
export function planFileText(plan: Plan): string {
  return serializeProject(planToProject(plan));
}
