/** Who is in the building in one trial: where each person stands, how fast they walk, when they start, which exit they favour. */
import { CSM, GROUPS, KNOWLEDGE, PRE_MOVEMENT, RESPONSE_PRESETS, ROUTE, UNCERTAINTY, WALKING_SPEED, WEIDMANN } from '../constants';
import type { GroupMix } from '../types';
import { dcos, dexp, dsin, D_PI } from '../utils/dmath';
import { deriveSeed, SeededRandom } from '../utils/seeds';
import { fieldAt } from './fields';
import { exitKnowledgeOf } from './knowledge';
import { moveBlocked } from './geometry';
import { cellOfPoint } from './grid';
import { roomReactionS, spaceAreas } from './reaction';
import { spacesOf } from './spaces';
import type { AgentSample, AgentSampling, SimContext, SimOptions, TrialParams } from './simTypes';

type Kind = 'adult' | 'child' | 'elderly' | 'wheelchair';
export const KINDS: readonly Kind[] = ['adult', 'child', 'elderly', 'wheelchair'];
const SPEED_PARAMS: Record<Kind, [number, number, number, number]> = {
  adult: [WALKING_SPEED.adultMean, WALKING_SPEED.adultStdDev, WALKING_SPEED.adultMin, WALKING_SPEED.adultMax],
  child: [WALKING_SPEED.childMean, WALKING_SPEED.childStdDev, WALKING_SPEED.childMin, WALKING_SPEED.childMax],
  elderly: [WALKING_SPEED.elderlyMean, WALKING_SPEED.elderlyStdDev, WALKING_SPEED.elderlyMin, WALKING_SPEED.elderlyMax],
  wheelchair: [WALKING_SPEED.wheelchairMean, WALKING_SPEED.wheelchairStdDev, WALKING_SPEED.wheelchairMin, WALKING_SPEED.wheelchairMax],
};

/**
 * How many of each kind an area holds: its mix, rounded so that the numbers add up (largest remainder). Drawing each
 * person's kind at random instead would put a wheelchair user in one run in twenty-five of a two-person room with 2 %
 * wheelchair users, and that one run would then decide the 95th percentile.
 */
export function kindCounts(mix: GroupMix, people: number): number[] {
  const total = KINDS.reduce((t, k) => t + Math.max(0, mix[k]), 0);
  if (total <= 0) return [people, 0, 0, 0];
  const exact = KINDS.map((k) => (Math.max(0, mix[k]) / total) * people);
  const out = exact.map((v) => Math.floor(v + 1e-9));
  const byRemainder = exact.map((v, k) => ({ k, rest: v - out[k]! })).sort((a, b) => b.rest - a.rest || a.k - b.k);
  for (let left = people - out.reduce((t, v) => t + v, 0), i = 0; left > 0; left--, i++) out[byRemainder[i % 4]!.k]!++;
  return out;
}

/** The kinds of an area's people in random order. */
function shuffledKinds(mix: GroupMix, people: number, rng: SeededRandom): Kind[] {
  const list: Kind[] = [];
  kindCounts(mix, people).forEach((n, k) => { for (let i = 0; i < n; i++) list.push(KINDS[k]!); });
  for (let i = list.length - 1; i > 0; i--) { const j = rng.int(i + 1); const t = list[i]!; list[i] = list[j]!; list[j] = t; }
  return list;
}

/**
 * Real crowds are not independent individuals: about 70 % of pedestrians move in groups, mostly pairs (Moussaïd et al. 2010).
 * Companions wait for the slowest of them to be ready, walk at the pace of the slowest and leave by the same exit
 * (families, friends, a teacher with pupils). Draws are made in a fixed order so that paired runs stay paired.
 */
/**
 * Companions start near their group's first member, inside the same people area: a spot outside the area's own start
 * cells (another area, a hazard zone, the far side of a wall) is not used, and the companion stands at the leader's spot.
 */
function formGroups(out: AgentSampling[], start: number, rng: SeededRandom, noPre: boolean, ctx: SimContext, areaCells: Set<number>): void {
  let i = start;
  while (i < out.length) {
    const u = rng.next();
    let size = u < GROUPS.size1 ? 1 : u < GROUPS.size1 + GROUPS.size2 ? 2 : u < GROUPS.size1 + GROUPS.size2 + GROUPS.size3 ? 3 : 4;
    size = Math.min(size, out.length - i);
    if (size > 1) {
      const lead = out[i]!;
      let slowest = lead.freeSpeed;
      let latest = lead.preMovementDelay;
      let slowestOwn = lead.ownDelay ?? 0;
      for (let k = 1; k < size; k++) {
        slowest = Math.min(slowest, out[i + k]!.freeSpeed);
        latest = Math.max(latest, out[i + k]!.preMovementDelay);
        slowestOwn = Math.max(slowestOwn, out[i + k]!.ownDelay ?? 0);
      }
      // a group with a wheelchair user goes the way the wheelchair can go
      const chairMember = ctx.narrowForChair ? out.slice(i, i + size).find((a) => a.kind === 3 && a.exitIdx >= 0) : undefined;
      if (chairMember) { lead.exitIdx = chairMember.exitIdx; lead.exitChoice = chairMember.exitChoice; }
      for (let k = 0; k < size; k++) {
        const a = out[i + k]!;
        a.freeSpeed = slowest;
        if (!noPre) { a.preMovementDelay = latest; a.ownDelay = slowestOwn; }
        if (k > 0) {
          a.startCell = lead.startCell;
          const dx = (rng.next() - 0.5) * GROUPS.spreadM;
          const dy = (rng.next() - 0.5) * GROUPS.spreadM;
          const spot = companionSpot(ctx, areaCells, lead.x, lead.y, dx, dy, k);
          a.x = spot.x;
          a.y = spot.y;
          // a wheelchair user with no way out keeps that (-1) rather than following companions through a door it cannot pass
          if (!(a.kind === 3 && ctx.narrowForChair && a.exitIdx < 0)) { a.exitChoice = lead.exitChoice; a.exitIdx = lead.exitIdx; }
          a.perceive = lead.perceive; a.replans = lead.replans; a.habit = lead.habit;
        }
      }
    }
    i += size;
  }
}

/**
 * Where a companion stands: the drawn offset from the group's first member if that spot is in the same people area and
 * not behind a wall; otherwise the same offset mirrored, then halved, then a ring of spots round the first member. Only
 * when none is usable does the companion stand at the first member's own spot. The random draws are the same whatever
 * is chosen, so paired runs stay paired. (Before 7 December 2026 a companion whose drawn spot fell on furniture stood
 * exactly on the first member, and in seated halls such pairs could lock each other in place for the rest of the run.)
 */
function companionSpot(ctx: SimContext, areaCells: Set<number>, lx: number, ly: number, dx: number, dy: number, k: number): { x: number; y: number } {
  const ok = (x: number, y: number) => {
    const c = cellOfPoint(ctx.grid, x, y);
    return c !== null && areaCells.has(c.row * ctx.grid.cols + c.col) && !moveBlocked(ctx.grid.solid, lx, ly, x, y);
  };
  const tries: [number, number][] = [[dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy], [dx / 2, dy / 2], [-dx / 2, -dy / 2]];
  const r = Math.max(GROUPS.spreadM / 2, 0.35);
  for (let q = 0; q < 8; q++) {
    const ang = ((q + 2 * k) * Math.PI) / 4; // each companion of a group starts round the ring at a different place
    tries.push([r * Math.cos(ang), r * Math.sin(ang)]);
  }
  for (const [ox, oy] of tries) if ((ox !== 0 || oy !== 0) && ok(lx + ox, ly + oy)) return { x: lx + ox, y: ly + oy };
  return { x: lx, y: ly };
}

/**
 * Nobody starts inside somebody else. The places above are drawn independently, so in a full room some overlap; whoever
 * does moves to the nearest free spot of the same people area with nothing solid in between. If the area is too full to
 * have one, they stay and the movement model eases them apart. No random draw is used, so paired runs stay paired.
 */
const RING_DIRS = Array.from({ length: 12 }, (_, q) => [dcos((q * D_PI) / 6), dsin((q * D_PI) / 6)] as const);
const RINGS = [0.3, 0.45, 0.6, 0.8, 1.0, 1.3, 1.6, 2.0, 2.5];
function spreadOut(out: AgentSample, ctx: SimContext, cells: Set<number>[]): void {
  const { grid } = ctx;
  const B = 2 * CSM.radius.wheelchair;
  const width = Math.ceil((grid.cols * grid.metresPerCell) / B) + 2;
  const key = (x: number, y: number): number => (Math.floor((y - grid.originY) / B) + 1) * width + Math.floor((x - grid.originX) / B) + 1;
  const placed = new Map<number, number[]>();
  const free = (x: number, y: number, r: number): boolean => {
    const k = key(x, y);
    for (const dk of [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1])
      for (const j of placed.get(k + dk) ?? []) {
        const b = out[j]!;
        if ((b.x - x) ** 2 + (b.y - y) ** 2 < (r + b.radius!) ** 2) return false;
      }
    return true;
  };
  out.forEach((a, i) => {
    const r = a.radius ?? CSM.radius.adult;
    const area = cells[a.clusterIdx];
    if (area && area.size > 0 && !free(a.x, a.y, r)) {
      search: for (const d of RINGS) for (let q = 0; q < RING_DIRS.length; q++) {
        const [ux, uy] = RING_DIRS[(q + 5 * i) % RING_DIRS.length]!; // each person looks round a different way first
        const x = a.x + d * ux, y = a.y + d * uy;
        const c = cellOfPoint(grid, x, y);
        if (!c || !area.has(c.row * grid.cols + c.col) || moveBlocked(grid.solid, a.x, a.y, x, y) || !free(x, y, r)) continue;
        a.x = x; a.y = y;
        break search;
      }
    }
    const k = key(a.x, a.y);
    const list = placed.get(k);
    if (list) list.push(i); else placed.set(k, [i]);
  });
}

const clampU = (v: number, lo: number = UNCERTAINTY.clampLo, hi: number = UNCERTAINTY.clampHi): number => Math.min(hi, Math.max(lo, v));

export function sampleAgents(ctx: SimContext, rng: SeededRandom, opts: SimOptions = {}): AgentSample {
  const { grid, plan } = ctx;
  // the trial's own draw of the uncertain inputs comes first, so it is the same whatever else is switched on or off
  const drawn: TrialParams = {
    preMovement: clampU(dexp(UNCERTAINTY.preMovementSigma * rng.normal()), UNCERTAINTY.preMovementLo, UNCERTAINTY.preMovementHi),
    speed: clampU(1 + UNCERTAINTY.walkingSpeedSigma * rng.normal()),
    doorFlow: clampU(1 + UNCERTAINTY.doorFlowSigma * rng.normal()),
    timeGap: clampU(1 + UNCERTAINTY.timeGapSigma * rng.normal()),
  };
  const params: TrialParams = opts.noParamUncertainty ? { preMovement: 1, speed: 1, doorFlow: 1, timeGap: 1 } : (opts.trialParams ?? drawn);
  const response = RESPONSE_PRESETS[plan.response ?? 'typical'] ?? RESPONSE_PRESETS.typical;
  // One reaction time per room and trial, from a stream of its own, so that a change elsewhere leaves a room's draw alone.
  const rooms = spacesOf(grid);
  const roomStream = Math.floor(rng.next() * 4294967296);
  const areas = spaceAreas(grid);
  const roomDelay = Array.from({ length: rooms.count + 1 }, (_, s) => { // entry s is space s - 1; entry 0 is for anywhere that is in no space
    const median = roomReactionS(plan.response, areas[s - 1] ?? 0);
    return median > 0 ? new SeededRandom(deriveSeed(roomStream, s)).lognormalCapped(median, response.sigma, PRE_MOVEMENT.tailZ) * params.preMovement : 0;
  });
  // Who thinks only of the everyday doors: again a stream of its own, so nothing else about a trial changes with it.
  const onlyEveryday = ctx.everyday && opts.staticRouting !== true ? KNOWLEDGE.onlyEverydayShare[exitKnowledgeOf(plan)] : 0;
  const knowing = new SeededRandom(deriveSeed(roomStream, 1_000_003));
  const m = grid.metresPerCell;
  const out: AgentSample = [];
  out.params = params;
  ctx.clusters.forEach((cl, ci) => {
    const clusterStart = out.length;
    const kinds = shuffledKinds(cl.mix, cl.people, rng);
    for (let k = 0; k < cl.people; k++) {
      if (cl.cells.length === 0) {
        out.push({ clusterId: cl.id, clusterIdx: ci, startCell: { row: 0, col: 0 }, x: 0, y: 0, freeSpeed: WEIDMANN.v0, preMovementDelay: 0, exitChoice: '', exitIdx: -1, perceive: [], replans: false, radius: CSM.radius.adult });
        continue;
      }
      let pick: number;
      if (cl.cum) {
        const u = rng.next();
        let lo = 0;
        let hi = cl.cum.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cl.cum[mid]! < u) lo = mid + 1; else hi = mid; }
        pick = lo;
      } else pick = rng.int(cl.cells.length);
      const idx = cl.cells[pick]!;
      const row = (idx / grid.cols) | 0;
      const col = idx - row * grid.cols;
      const cx = grid.originX + (col + 0.5) * m;
      const cy = grid.originY + (row + 0.5) * m;
      const ox = (rng.next() - 0.5) * m;
      const oy = (rng.next() - 0.5) * m;
      // a cell can straddle a wall face: nobody may start on the far side of it (or inside the wall)
      let x = cx + ox;
      let y = cy + oy;
      if (moveBlocked(grid.solid, cx, cy, x, y)) {
        x = cx - ox; y = cy - oy;
        if (moveBlocked(grid.solid, cx, cy, x, y)) { x = cx; y = cy; }
      }
      const kind = kinds[k]!;
      const [mean, sd, lo, hi] = SPEED_PARAMS[kind];
      const freeSpeed = rng.truncatedNormal(mean, sd, lo, hi) * params.speed;
      const own = opts.noPreMovement ? 0 : rng.lognormalCapped(PRE_MOVEMENT.personMedian, PRE_MOVEMENT.personSigma, PRE_MOVEMENT.tailZ);
      const delay = opts.noPreMovement ? 0 : roomDelay[rooms.spaceOf[idx]! + 1]! + own;
      // Always draw the same random numbers, so a static and a dynamic run of one seed are paired.
      const perceiveRaw = ctx.exitIds.map(() => rng.lognormal(1, ROUTE.perceptionSigma));
      const replanRoll = rng.next();
      const staticMode = opts.staticRouting === true;
      const perceive = staticMode ? perceiveRaw.map(() => 1) : perceiveRaw;
      // ENG-07: a wheelchair user only considers ways out that a wheelchair can pass
      const chair = kind === 'wheelchair' && ctx.hazards.plainChair !== undefined;
      const Tk = chair ? ctx.hazards.plainChair! : ctx.hazards.plain; // the building as they remember it
      const forced = cl.preferredExitIdx >= 0 && Number.isFinite(fieldAt(Tk[cl.preferredExitIdx]!, grid, idx));
      let exitIdx = -1;
      const habit = knowing.next() < onlyEveryday && ctx.everyday!.some((v, e) => v === 1 && Number.isFinite(fieldAt(Tk[e]!, grid, idx)));
      if (forced) exitIdx = cl.preferredExitIdx;
      else {
        let best = Infinity;
        for (let e = 0; e < ctx.exitIds.length; e++) {
          if (habit && ctx.everyday![e] === 0) continue;
          const v = fieldAt(Tk[e]!, grid, idx) * perceive[e]!;
          if (v < best) { best = v; exitIdx = e; }
        }
      }
      const replans = !staticMode && !forced && !habit && replanRoll < ROUTE.replannerShare;
      out.push({
        clusterId: cl.id, clusterIdx: ci, startCell: { row, col }, x, y, freeSpeed,
        preMovementDelay: plan.alarmTimeSeconds + delay, ownDelay: own,
        exitChoice: exitIdx >= 0 ? ctx.exitIds[exitIdx]! : '', exitIdx, perceive, replans, ...(habit ? { habit } : {}), radius: CSM.radius[kind], kind: KINDS.indexOf(kind),
      });
    }
    if (cl.cells.length > 0 && opts.noGroups !== true) formGroups(out, clusterStart, rng, opts.noPreMovement === true, ctx, new Set(cl.cells));
  });
  spreadOut(out, ctx, ctx.clusters.map((cl) => new Set(cl.cells)));
  return out;
}
