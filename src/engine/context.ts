/** Everything about a plan that is the same in every trial: the grid, the routing fields, the capacities, where people start. */
import { ACCESS, ASSEMBLY, DOOR, PRE_MOVEMENT, RESPONSE_PRESETS, SIM, UNCERTAINTY, WALKING_SPEED, WEIDMANN } from '../constants';
import { everydayExits } from './knowledge';
import type { Plan } from '../types';
import { dexp } from '../utils/dmath';
import { pointInPolygon, polygonArea, polygonCentroid } from '../utils/geo';
import { peopleSources } from '../utils/sources';
import { stableJson, textHash } from '../uq/manifest';
import { doorCapacity, doorCapacityOf } from './doors';
import { cellCentre, cellOfPoint, linksClosedAtNarrowDoors, rasterize } from './grid';
import { buildHazardRuntime, type HazardOptions } from './hazards';
import { roomReactionS, spaceAreas } from './reaction';
import type { ClusterInfo, SimContext } from './simTypes';

/**
 * ENG-18. The grid and the routing fields depend only on the geometry, the hazards and whether anybody uses a wheelchair.
 * A change that leaves those alone (a head count, the reaction, an exit assignment) reuses them. So does the alarm time,
 * unless there is a fire: the exits let its smoke out from the alarm on.
 */
interface Prepared { grid: ReturnType<typeof rasterize>; hazards: ReturnType<typeof buildHazardRuntime>; narrow: ReturnType<typeof linksClosedAtNarrowDoors> }
const prepared = new Map<string, Prepared>();
const PREPARED_KEEP = 4;
let preparedHits = 0;
/** How many contexts reused prepared geometry (for tests and the diagnostics page). */
export function preparedReuseCount(): number { return preparedHits; }

function geometryKey(plan: Plan, anyChairs: boolean, hazardOpts: HazardOptions): string {
  return textHash(stableJson({
    m: plan.metresPerCell, per: plan.buildingPerimeterWorld, walls: plan.wallSegments ?? plan.wallsWorld, src: plan.source, obs: plan.obstaclesWorld,
    doors: plan.doors, hz: plan.hazards, fire: plan.hazards.some((h) => h.kind === 'fire_origin') ? [plan.alarmTimeSeconds, plan.container?.heightM ?? null, (plan.rooms ?? []).map((q) => [q.at, q.heightM ?? null])] : null, zones: plan.zones ?? [], chairs: anyChairs, opts: { fa: hazardOpts.fireAvoidance !== false },
  }));
}

export function buildSimContext(plan: Plan, hazardOpts: HazardOptions = {}): SimContext {
  for (const d of plan.doors) doorCapacity(d.widthM, DOOR.specificFlowDefault, d.id); // throws InvalidDoorError
  // ENG-07: wheelchair users route on their own fields, in which every door narrower than a wheelchair is closed
  const anyChairs = peopleSources(plan).some((c) => c.people > 0 && c.groupMix.wheelchair > 0);
  const key = geometryKey(plan, anyChairs, hazardOpts);
  let prep = prepared.get(key);
  if (prep) preparedHits++;
  else {
    const g = rasterize(plan);
    const nr = anyChairs ? linksClosedAtNarrowDoors(g, ACCESS.wheelchairClearWidthM) : null;
    const exitIds0 = plan.doors.filter((d) => d.isExit && g.exits.has(d.id)).map((d) => d.id);
    const chairOpts = nr
      ? { links: nr.links, diag: nr.diag, narrowExits: new Set(g.doorLines.filter((_, k) => nr.narrow[k]).filter((l) => l.isExit).map((l) => l.id)) }
      : undefined;
    prep = { grid: g, hazards: buildHazardRuntime(plan, g, exitIds0, { ...hazardOpts, chair: chairOpts }), narrow: nr };
    prepared.set(key, prep);
    if (prepared.size > PREPARED_KEEP) prepared.delete(prepared.keys().next().value!);
  }
  const grid = prep.grid;
  const exitIds = plan.doors.filter((d) => d.isExit && grid.exits.has(d.id)).map((d) => d.id);
  const exitIndex = new Map(exitIds.map((id, i) => [id, i]));
  const capacity = new Float64Array(exitIds.length);
  const doorCap = new Float64Array(grid.doorLines.length);
  const doorById = new Map(plan.doors.map((d) => [d.id, d]));
  // ENG-12: each door's capacity comes from its own basis (handbook value for its type, measured, code, or not limited)
  grid.doorLines.forEach((l, k) => { const d = doorById.get(l.id); doorCap[k] = d ? doorCapacityOf(d).pps : doorCapacity(l.widthM, DOOR.specificFlowDefault, l.id); });
  const exitDoor = new Int32Array(exitIds.length);
  exitIds.forEach((id, k) => { exitDoor[k] = grid.doorLines.findIndex((l) => l.id === id); });
  const exitCellFlag = exitIds.map((id, k) => {
    const flag = new Uint8Array(grid.rows * grid.cols);
    for (const c of grid.exits.get(id)!) flag[c.row * grid.cols + c.col] = 1;
    const door = plan.doors.find((d) => d.id === id)!;
    capacity[k] = doorCapacityOf(door).pps;
    return flag;
  });
  const narrow = prep.narrow;
  const hazards = prep.hazards;
  const T0 = hazards.epochs[0]!.T;
  // People are placed on the building's floor as drawn. A zone that is already closed at t = 0 still has the people who
  // were standing in it: they walk out by the zone's escape field (hazards.ts).
  const walk0 = grid.walk;
  const escape0 = hazards.epochs[0]!.escape;

  const clusters: ClusterInfo[] = [];
  const unreachableClusters: string[] = [];
  const claimed = new Uint8Array(walk0.length); // a floor cell belongs to ONE people area, so overlapping areas cannot double-count
  for (const cl of peopleSources(plan)) {
    const cells: number[] = [];
    let cum: number[] | undefined;
    if (cl.hotspot) {
      const { at, radiusM } = cl.hotspot;
      const sigma = Math.max(1e-6, radiusM / 2);
      const w: number[] = [];
      for (let i = 0; i < walk0.length; i++) {
        if (!walk0[i]) continue;
        const c = cellCentre(grid, i);
        const d2 = (c.x - at.x) * (c.x - at.x) + (c.y - at.y) * (c.y - at.y);
        if (d2 <= radiusM * radiusM) { cells.push(i); w.push(dexp(-d2 / (2 * sigma * sigma))); }
      }
      if (cells.length > 0) {
        const total = w.reduce((a, b) => a + b, 0);
        let acc = 0;
        cum = w.map((v) => (acc += v / total));
        cum[cum.length - 1] = 1;
      }
    } else {
      for (let i = 0; i < walk0.length; i++) {
        if (walk0[i] && !claimed[i] && pointInPolygon(cellCentre(grid, i), cl.polygonWorld)) { cells.push(i); claimed[i] = 1; }
      }
    }
    // nobody starts wedged in a gap narrower than a body (between two desks, behind a pillar) if the area has open floor
    if (cells.length > 0) {
      const open: number[] = [];
      const openCum: number[] = [];
      cells.forEach((i, k) => { if (!grid.tight[i]) { open.push(i); if (cum) openCum.push(cum[k]! - (k > 0 ? cum[k - 1]! : 0)); } });
      if (open.length > 0 && open.length < cells.length) {
        cells.length = 0;
        cells.push(...open);
        if (cum) {
          const tot = openCum.reduce((a, b) => a + b, 0) || 1;
          let acc = 0;
          cum = openCum.map((v) => (acc += v / tot));
          cum[cum.length - 1] = 1;
        }
      }
    }
    if (cells.length === 0) {
      const ctr = cl.hotspot ? cl.hotspot.at : polygonCentroid(cl.polygonWorld);
      const c = cellOfPoint(grid, ctr.x, ctr.y);
      if (c && walk0[c.row * grid.cols + c.col]) cells.push(c.row * grid.cols + c.col);
    }
    const reachable: number[] = [];
    for (let e = 0; e < exitIds.length; e++) {
      if (cells.some((i) => Number.isFinite(T0[e]![i]))) reachable.push(e);
    }
    // standing inside a closed zone from which there is a way out: every exit that is open counts as reachable
    if (reachable.length === 0 && escape0 && cells.some((i) => escape0[i]! < Infinity)) {
      for (let e = 0; e < exitIds.length; e++) if (!hazards.epochs[0]!.blockedExits.has(exitIds[e]!)) reachable.push(e);
    }
    if (reachable.length === 0) unreachableClusters.push(cl.id);
    const Tc = hazards.epochs[0]!.Tchair;
    const chairReachable = !Tc || cells.some((i) => Tc.some((f) => Number.isFinite(f[i]!)));
    const pref = plan.clusterExitAssignment?.[cl.id];
    clusters.push({
      id: cl.id,
      label: cl.label,
      people: Math.max(0, Math.round(cl.people)),
      mix: cl.groupMix,
      cells,
      cum,
      reachableExitIdx: reachable,
      preferredExitIdx: pref !== undefined ? (exitIndex.get(pref) ?? -1) : -1,
      chairReachable,
    });
  }
  const totalPeople = clusters.reduce((s, c) => s + c.people, 0);
  return {
    plan, grid, exitIds, exitIndex, capacity, exitCellFlag, exitDoor, doorCapacity: doorCap, hazards, clusters, unreachableClusters,
    narrowForChair: narrow ? narrow.narrow : null,
    everyday: everydayExits(plan, exitIds),
    assembly: (plan.assemblyAreas ?? []).filter((a) => a.polygonWorld.length >= 3).map((a) => {
      const c = polygonCentroid(a.polygonWorld);
      return { id: a.id, label: a.label, x: c.x, y: c.y, capacity: a.capacity ?? Math.floor(Math.abs(polygonArea(a.polygonWorld)) * ASSEMBLY.standingDensity), capacityAssumed: a.capacity === undefined };
    }),
    totalPeople,
    timeLimitS: plan.maxTimeS && plan.maxTimeS > 0 ? plan.maxTimeS : timeLimitFor(plan, T0, clusters, capacity, totalPeople, Math.max(0, ...spaceAreas(grid))),
  };
}

/**
 * How long a run is allowed to take when the plan does not say. A generous hand estimate of the clearance time (alarm,
 * the slowest reaction, the longest walk at a slow pace, the whole crowd through the exits at their lowest capacity),
 * doubled, and never less than the 20 minutes V3 used for everything. A run that reaches the limit is reported as
 * "not finished", never mistaken for people who are trapped.
 */
export function timeLimitFor(plan: Plan, T0: Float32Array[], clusters: ClusterInfo[], capacity: Float64Array, totalPeople: number, largestRoomM2: number): number {
  const resp = RESPONSE_PRESETS[plan.response ?? 'typical'] ?? RESPONSE_PRESETS.typical;
  const slowestStart = plan.alarmTimeSeconds + roomReactionS(plan.response, largestRoomM2) * dexp(resp.sigma * PRE_MOVEMENT.tailZ) * UNCERTAINTY.preMovementHi + PRE_MOVEMENT.personMedian * dexp(PRE_MOVEMENT.personSigma * PRE_MOVEMENT.tailZ);
  let farthest = 0;
  for (const cl of clusters) {
    if (cl.people <= 0) continue;
    for (const i of cl.cells) {
      let best = Infinity;
      for (const T of T0) if (T[i]! < best) best = T[i]!;
      if (best < Infinity && best > farthest) farthest = best;
    }
  }
  const slowWalk = farthest * (WEIDMANN.v0 / WALKING_SPEED.wheelchairMin);
  let cap = 0;
  for (const c of capacity) cap += c;
  const throughDoors = cap > 0 ? totalPeople / (cap * UNCERTAINTY.clampLo) : 0;
  const estimate = slowestStart + slowWalk + throughDoors;
  return Math.min(SIM.maxTimeCapS, Math.max(SIM.maxTimeS, Math.ceil((SIM.timeLimitFactor * estimate) / 60) * 60));
}
