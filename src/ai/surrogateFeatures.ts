import { KNOWLEDGE, RESPONSE_PRESETS } from '../constants';
import { buildSimContext } from '../engine/agents';
import { cellOfPoint } from '../engine/grid';
import { exitKnowledgeOf } from '../engine/knowledge';
import { roomReactionS, spaceAreas } from '../engine/reaction';
import { spacesOf } from '../engine/spaces';
import type { Plan } from '../types';
import { polygonCentroid } from '../utils/geo';

/** Names, in order, of the numbers the estimator model is given. Keep in step with `names` in surrogate.ts. */
export const FEATURE_NAMES = [
  'ln_people', 'mean_exit_time_s', 'p90_exit_time_s', 'capacity_pps', 'clear_time_s', 'n_exits',
  'alarm_s', 'fire', 'fire_to_exit_m', 'fire_to_people_m', 'vulnerable_share', 'reaction_s', 'busiest_exit_s', 'busiest_room_s', 'habit_share', 'turned_back_share', 'reaction_spread',
] as const;

/**
 * Turn a plan into the numbers the estimator needs. Everything is physical and cheap: one fast-marching solve gives each
 * person's walking time to the nearest exit; the door capacities give how fast the exits can drain the room. Two
 * are the queues a plan is built to have: how long the busiest exit needs for the people who make for it, and how
 * long the busiest room needs to empty through its own doors (a classroom's 0.9 m door holds up its class long before
 * the corridor exits do). Without them the estimate only worked for single rooms. Two are what people do not know: the share
 * who think only of the door they came in by, and the share who first walk to an exit that is blocked. The last is how far apart
 * rooms start: sleeping people wake at very different times.
 */
export function planFeatures(plan: Plan): number[] | null {
  let ctx;
  try {
    ctx = buildSimContext(plan);
  } catch {
    return null;
  }
  if (ctx.exitIds.length === 0 || ctx.totalPeople <= 0) return null;
  const T0 = ctx.hazards.epochs[0]!.T;
  const times: { t: number; w: number }[] = [];
  const areas = spaceAreas(ctx.grid);
  const { spaceOf } = spacesOf(ctx.grid);
  let reaction = 0;
  let vulnerable = 0;
  let people = 0;
  const nearestTo = new Float64Array(ctx.exitIds.length);
  const habit = ctx.everyday ? KNOWLEDGE.onlyEverydayShare[exitKnowledgeOf(plan)] : 0;
  const plain = ctx.hazards.plain;
  let turnedBack = 0;
  const inSpace = new Map<number, number>();
  for (const cl of ctx.clusters) {
    if (cl.cells.length === 0 || cl.people <= 0) continue;
    const w = cl.people / cl.cells.length;
    for (const c of cl.cells) {
      let best = Infinity;
      let bestE = -1;
      for (let e = 0; e < T0.length; e++) if (T0[e]![c]! < best) { best = T0[e]![c]!; bestE = e; }
      let main = bestE; // the nearest door they came in by
      if (habit > 0) { let bm = Infinity; for (let e = 0; e < T0.length; e++) if (ctx.everyday![e] && T0[e]![c]! < bm) { bm = T0[e]![c]!; main = e; } }
      if (bestE >= 0) { times.push({ t: best, w }); nearestTo[bestE] = nearestTo[bestE]! + w * (1 - habit); nearestTo[main] = nearestTo[main]! + w * habit; }
      let thought = -1; // the exit they set out for, before they learn that it is shut
      for (let e = 0; e < plain.length; e++) if (Number.isFinite(plain[e]![c]!) && (thought < 0 || plain[e]![c]! < plain[thought]![c]!)) thought = e;
      if (thought >= 0 && !Number.isFinite(T0[thought]![c]!)) turnedBack += w;
      const space = spaceOf[c]!;
      if (space >= 0) inSpace.set(space, (inSpace.get(space) ?? 0) + w);
      reaction += w * roomReactionS(plan.response, areas[spaceOf[c]!] ?? 0);
    }
    vulnerable += cl.people * (1 - (cl.mix.adult ?? 1));
    people += cl.people;
  }
  if (times.length === 0) return null;
  times.sort((a, b) => a.t - b.t);
  const totalW = times.reduce((s, x) => s + x.w, 0);
  const mean = times.reduce((s, x) => s + x.t * x.w, 0) / totalW;
  let acc = 0;
  let p90 = times[times.length - 1]!.t;
  for (const x of times) {
    acc += x.w;
    if (acc >= 0.9 * totalW) { p90 = x.t; break; }
  }
  let capacity = 0;
  for (const c of ctx.capacity) capacity += c;
  let busiestExit = 0;
  ctx.capacity.forEach((c, e) => { busiestExit = Math.max(busiestExit, nearestTo[e]! / Math.max(1e-6, c)); });
  // what each room can pass: the doors it has a side on, each found from a spot a step in front of and behind the door
  const leaving = new Map<number, number>();
  const { grid } = ctx;
  const spaceAt = (x: number, y: number): number => { const c = cellOfPoint(grid, x, y); return c ? spaceOf[c.row * grid.cols + c.col] ?? -1 : -1; };
  grid.doorLines.forEach((d, k) => {
    const mx = (d.ax + d.bx) / 2; const my = (d.ay + d.by) / 2;
    const step = 0.2 + grid.metresPerCell;
    for (const s of new Set([spaceAt(mx + d.nx * step, my + d.ny * step), spaceAt(mx - d.nx * step, my - d.ny * step)])) if (s >= 0) leaving.set(s, (leaving.get(s) ?? 0) + ctx.doorCapacity[k]!);
  });
  let busiestRoom = 0;
  for (const [s, n] of inSpace) if (leaving.has(s)) busiestRoom = Math.max(busiestRoom, n / Math.max(1e-6, leaving.get(s)!));
  const fire = plan.hazards.find((h) => h.kind === 'fire_origin' && h.polygonWorld && h.polygonWorld.length > 0);
  let fireToExit = 0;
  let fireToPeople = 0;
  if (fire) {
    const f = polygonCentroid(fire.polygonWorld!);
    const exits = plan.doors.filter((d) => ctx.exitIds.includes(d.id));
    fireToExit = Math.min(...exits.map((d) => Math.hypot((d.startWorld.x + d.endWorld.x) / 2 - f.x, (d.startWorld.y + d.endWorld.y) / 2 - f.y)));
    let sw = 0;
    let sd = 0;
    for (const cl of plan.clusters) {
      const c = polygonCentroid(cl.polygonWorld);
      sd += cl.people * Math.hypot(c.x - f.x, c.y - f.y);
      sw += cl.people;
    }
    fireToPeople = sw > 0 ? sd / sw : 0;
  }
  return [
    Math.log(Math.max(1, ctx.totalPeople)), mean, p90, capacity, ctx.totalPeople / Math.max(1e-6, capacity), ctx.exitIds.length,
    plan.alarmTimeSeconds, fire ? 1 : 0, fireToExit, fireToPeople, people > 0 ? vulnerable / people : 0,
    people > 0 ? reaction / people : 0, busiestExit, busiestRoom, habit, people > 0 ? turnedBack / people : 0,
    (RESPONSE_PRESETS[plan.response ?? 'typical'] ?? RESPONSE_PRESETS.typical).sigma,
  ];
}
