/** Who is in the building in one trial: where each person stands, how fast they walk, when they start, which exit they favour. */
import { CSM, GROUPS, PRE_MOVEMENT, RESPONSE_PRESETS, ROUTE, UNCERTAINTY, WALKING_SPEED, WEIDMANN } from '../constants';
import type { GroupMix } from '../types';
import { dexp } from '../utils/dmath';
import type { SeededRandom } from '../utils/seeds';
import { fieldAt } from './fields';
import { moveBlocked } from './geometry';
import { cellOfPoint } from './grid';
import type { AgentSample, AgentSampling, SimContext, SimOptions, TrialParams } from './simTypes';

type Kind = 'adult' | 'child' | 'elderly' | 'wheelchair';
export const KINDS: readonly Kind[] = ['adult', 'child', 'elderly', 'wheelchair'];
const SPEED_PARAMS: Record<Kind, [number, number, number, number]> = {
  adult: [WALKING_SPEED.adultMean, WALKING_SPEED.adultStdDev, WALKING_SPEED.adultMin, WALKING_SPEED.adultMax],
  child: [WALKING_SPEED.childMean, WALKING_SPEED.childStdDev, WALKING_SPEED.childMin, WALKING_SPEED.childMax],
  elderly: [WALKING_SPEED.elderlyMean, WALKING_SPEED.elderlyStdDev, WALKING_SPEED.elderlyMin, WALKING_SPEED.elderlyMax],
  wheelchair: [WALKING_SPEED.wheelchairMean, WALKING_SPEED.wheelchairStdDev, WALKING_SPEED.wheelchairMin, WALKING_SPEED.wheelchairMax],
};

function pickKind(mix: GroupMix, u: number): Kind {
  const total = mix.adult + mix.child + mix.elderly + mix.wheelchair;
  if (total <= 0) return 'adult';
  let acc = 0;
  for (const k of ['adult', 'child', 'elderly', 'wheelchair'] as Kind[]) {
    acc += mix[k] / total;
    if (u < acc) return k;
  }
  return 'adult';
}

/**
 * Real crowds are not independent individuals: about 70 % of pedestrians move in groups, mostly pairs (Moussaïd et al. 2010).
 * Companions start together, wait for the slowest to be ready, walk at the pace of the slowest and leave by the same exit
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
      for (let k = 1; k < size; k++) {
        slowest = Math.min(slowest, out[i + k]!.freeSpeed);
        latest = Math.max(latest, out[i + k]!.preMovementDelay);
      }
      // a group with a wheelchair user goes the way the wheelchair can go
      const chairMember = ctx.narrowForChair ? out.slice(i, i + size).find((a) => a.kind === 3 && a.exitIdx >= 0) : undefined;
      if (chairMember) { lead.exitIdx = chairMember.exitIdx; lead.exitChoice = chairMember.exitChoice; }
      for (let k = 0; k < size; k++) {
        const a = out[i + k]!;
        a.freeSpeed = slowest;
        a.preMovementDelay = noPre ? a.preMovementDelay : latest + GROUPS.gatherS;
        if (k > 0) {
          a.startCell = lead.startCell;
          const dx = (rng.next() - 0.5) * GROUPS.spreadM;
          const dy = (rng.next() - 0.5) * GROUPS.spreadM;
          const spot = companionSpot(ctx, areaCells, lead.x, lead.y, dx, dy, k);
          a.x = spot.x;
          a.y = spot.y;
          // a wheelchair user with no way out keeps that (-1) rather than following companions through a door it cannot pass
          if (!(a.kind === 3 && ctx.narrowForChair && a.exitIdx < 0)) { a.exitChoice = lead.exitChoice; a.exitIdx = lead.exitIdx; }
          a.perceive = lead.perceive; a.replans = lead.replans;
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

const clampU = (v: number): number => Math.min(UNCERTAINTY.clampHi, Math.max(UNCERTAINTY.clampLo, v));

export function sampleAgents(ctx: SimContext, rng: SeededRandom, opts: SimOptions = {}): AgentSample {
  const { grid, plan } = ctx;
  // the trial's own draw of the uncertain inputs comes first, so it is the same whatever else is switched on or off
  const drawn: TrialParams = {
    preMovement: clampU(dexp(UNCERTAINTY.preMovementSigma * rng.normal())),
    speed: clampU(1 + UNCERTAINTY.walkingSpeedSigma * rng.normal()),
    doorFlow: clampU(1 + UNCERTAINTY.doorFlowSigma * rng.normal()),
    timeGap: clampU(1 + UNCERTAINTY.timeGapSigma * rng.normal()),
  };
  const params: TrialParams = opts.noParamUncertainty ? { preMovement: 1, speed: 1, doorFlow: 1, timeGap: 1 } : (opts.trialParams ?? drawn);
  const response = RESPONSE_PRESETS[plan.response ?? 'typical'] ?? { median: PRE_MOVEMENT.median, sigma: PRE_MOVEMENT.sigma };
  const T0 = ctx.hazards.epochs[0]!.T;
  const m = grid.metresPerCell;
  const out: AgentSample = [];
  out.params = params;
  ctx.clusters.forEach((cl, ci) => {
    const clusterStart = out.length;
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
      const kind = pickKind(cl.mix, rng.next());
      const [mean, sd, lo, hi] = SPEED_PARAMS[kind];
      const freeSpeed = rng.truncatedNormal(mean, sd, lo, hi) * params.speed;
      const delay = opts.noPreMovement ? 0 : rng.lognormalCapped(response.median, response.sigma, PRE_MOVEMENT.tailZ) * params.preMovement;
      // Always draw the same random numbers, so a static and a dynamic run of one seed are paired.
      const perceiveRaw = ctx.exitIds.map(() => rng.lognormal(1, ROUTE.perceptionSigma));
      const replanRoll = rng.next();
      const staticMode = opts.staticRouting === true;
      const perceive = staticMode ? perceiveRaw.map(() => 1) : perceiveRaw;
      // ENG-07: a wheelchair user only considers ways out that a wheelchair can pass
      const Tk = kind === 'wheelchair' ? (ctx.hazards.epochs[0]!.Tchair ?? T0) : T0;
      const forced = cl.preferredExitIdx >= 0 && Number.isFinite(fieldAt(Tk[cl.preferredExitIdx]!, grid, idx));
      let exitIdx = -1;
      if (forced) exitIdx = cl.preferredExitIdx;
      else {
        let best = Infinity;
        for (let e = 0; e < ctx.exitIds.length; e++) {
          const v = fieldAt(Tk[e]!, grid, idx) * perceive[e]!;
          if (v < best) { best = v; exitIdx = e; }
        }
      }
      const replans = !staticMode && !forced && replanRoll < ROUTE.replannerShare;
      out.push({
        clusterId: cl.id, clusterIdx: ci, startCell: { row, col }, x, y, freeSpeed,
        preMovementDelay: plan.alarmTimeSeconds + delay,
        exitChoice: exitIdx >= 0 ? ctx.exitIds[exitIdx]! : '', exitIdx, perceive, replans, radius: CSM.radius[kind], kind: KINDS.indexOf(kind),
      });
    }
    if (cl.cells.length > 0 && opts.noGroups !== true) formGroups(out, clusterStart, rng, opts.noPreMovement === true, ctx, new Set(cl.cells));
  });
  return out;
}
