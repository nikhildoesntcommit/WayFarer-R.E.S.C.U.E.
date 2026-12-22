/** One evacuation from start to finish: the movement model, door capacity, hazards, route choice and the bookkeeping. */
import { CROWD, CSM, CURVES, DENSITY, FIRE, KNOWLEDGE, PRE_MOVEMENT, ROUTE, SIM, WEIDMANN } from '../constants';
import { dcos, dsin, fastExp, hyp } from '../utils/dmath';
import { createDensitySampler, newDensityRecord, type DensitySampler } from './density';
import { fieldAt } from './fields';
import { moveBlocked, nearestSolid, segmentsCross } from './geometry';
import { cellOfPoint } from './grid';
import { spacesOf } from './spaces';
import { cueTime, fireDoseRate, speedInSmoke } from './fire';
import { epochIndexAt, exitField, inHazard, zoneDoseRate } from './hazards';
import { weidmannSpeed } from './speed';
import type { AgentSample, RunResult, SimContext, SimOptions, TraceFrame, TrialParams } from './simTypes';

const PENDING = 0;
const MOVING = 1;
const OUT = 3;
const DEAD = 4;
const STUCK = 5;

const NEUTRAL: TrialParams = { preMovement: 1, speed: 1, doorFlow: 1, timeGap: 1 };

/** One density sampler per grid and crowd size on this thread (its scratch memory is reused by every run). */
const samplers = new WeakMap<object, { people: number; sampler: DensitySampler }>();
function samplerFor(ctx: SimContext, people: number): DensitySampler {
  const hit = samplers.get(ctx.grid);
  if (hit && hit.people === people) return hit.sampler;
  const sampler = createDensitySampler(ctx.grid, people);
  samplers.set(ctx.grid, { people, sampler });
  return sampler;
}

/**
 * One evacuation, start to finish (V4).
 *
 * People move in continuous space with the collision-free speed model (Tordeux, Chraibi & Seyfried 2016):
 *   direction = quickest-route direction + exponential repulsion from neighbours and walls,
 *   speed     = min(free speed, (distance to the person ahead - body size) / time gap).
 * Walls are exact line segments that nobody can cross. A door lets people through no faster than its SFPE capacity
 * (a token per person), so the handbook figure is an upper limit and crowding in front of the door can only make it worse.
 */
export function simulateRun(ctx: SimContext, agents: AgentSample, opts: SimOptions = {}): RunResult {
  const { grid, hazards } = ctx;
  const { rows, cols, links, solid } = grid;
  const m = grid.metresPerCell;
  const N = agents.length;
  const E = ctx.exitIds.length;
  const dt = opts.dtS ?? SIM.dtS;
  const params = agents.params ?? NEUTRAL;
  const Tgap = CSM.timeGapS * params.timeGap;
  const rad = DENSITY.neighbourhoodRadiusM;
  const rad2 = rad * rad;
  const CUT = CSM.cutoffM;
  const CUT2 = CUT * CUT;
  const relax = Math.min(1, dt / CSM.directionRelaxS);
  const rw = CSM.wallBodyRadiusM;
  const SE = solid.edges;
  const doorLines = grid.doorLines;
  const nDoors = doorLines.length;

  const x = new Float64Array(N);
  const y = new Float64Array(N);
  const ex = new Float64Array(N);
  const ey = new Float64Array(N);
  const cell = new Int32Array(N);
  const status = new Uint8Array(N);
  const slow = new Uint8Array(N); // 1 while queueing (shown in the preview, and what the others see of the queue)
  const exitIdx = new Int32Array(N);
  /** RES-04: the exit each person actually left by (-1 while inside or if never out) */
  const exitUsed = new Int16Array(N).fill(-1);
  const startT = new Float64Array(N);
  const free = new Float64Array(N);
  const radius = new Float64Array(N);
  const stall = new Float32Array(N);
  const nextStep = new Int32Array(N);
  const squeezeUntil = new Float32Array(N);
  const lastStep = new Int32Array(N);
  // ANL-01: where each person's time went. `lostT` is the time lost to other people and to doors: every moment spent
  // walking slower than one could have walked at that spot counts in proportion to the shortfall.
  const lostT = new Float32Array(N);
  const cell0 = new Int32Array(N);
  const tlReact = new Float32Array(N).fill(NaN);
  const tlFree = new Float32Array(N).fill(NaN);
  const tlDelayed = new Float32Array(N).fill(NaN);
  const delayCell = new Float32Array(rows * cols); // person-seconds lost at each cell
  const delayTau = new Float32Array(rows * cols); // the same, weighted by the walking time still to go from there (finds the head of a queue)
  // velocity of the last step, for the crowd-danger measures
  const velX = new Float32Array(N);
  const velY = new Float32Array(N);
  const wallClear = new Float32Array(N);
  const nearPt = { x: 0, y: 0 };
  /** between two solid things with no room for two to pass: something within `narrowM` here, and again on the far side */
  const squeezed = (x: number, y: number): boolean => {
    const d = nearestSolid(solid, x, y, nearPt);
    if (!(d > 1e-6 && d < CSM.narrowM)) return false;
    const k = CSM.narrowM / d;
    return nearestSolid(solid, x + (x - nearPt.x) * k, y + (y - nearPt.y) * k, nearPt) < CSM.narrowM;
  };
  for (let i = 0; i < N; i++) {
    const a = agents[i]!;
    x[i] = a.x;
    y[i] = a.y;
    const c0 = cellOfPoint(grid, a.x, a.y);
    cell[i] = c0 ? c0.row * cols + c0.col : a.startCell.row * cols + a.startCell.col;
    cell0[i] = cell[i]!;
    exitIdx[i] = a.exitIdx;
    startT[i] = opts.noPreMovement ? ctx.plan.alarmTimeSeconds : a.preMovementDelay;
    // sleeping people see nothing, and the smell of smoke seldom wakes them (2 of 10 in Lynch 1997, none of 6 in
    // Carskadon and Herz 2004): only the alarm does
    if (!opts.noPreMovement && ctx.plan.response !== 'asleep') {
      const own = a.ownDelay ?? 0;
      if (hazards.fires.length > 0) {
        // whoever can see the fire, or smoke coming into their room, does not wait for an alarm
        const room = Math.max(0, a.preMovementDelay - ctx.plan.alarmTimeSeconds - own);
        const seen = cueTime(hazards.fires, spacesOf(grid).spaceOf[cell[i]!]!) + Math.min(FIRE.cueDelayS, room) + own;
        if (seen < startT[i]!) startT[i] = seen;
      }
      // the people right beside a danger notice it a moment before the rest of the room
      for (const h of hazards.seen) {
        const room = Math.max(0, a.preMovementDelay - ctx.plan.alarmTimeSeconds - own);
        const c0 = cell[i]!;
        if (!h.inRoom[c0]) continue;
        // a room with the danger in it does not wait for the alarm either
        const cued = Math.min(startT[i]!, h.activeAt + Math.min(FIRE.cueDelayS, room) + own);
        startT[i] = cued > h.activeAt ? Math.min(cued, Math.max(h.activeAt + PRE_MOVEMENT.leastS, cued - h.lead[c0]!)) : cued;
      }
    }
    free[i] = a.freeSpeed;
    radius[i] = a.radius ?? CSM.radius.adult;
    wallClear[i] = a.wallClear ?? CSM.wallBodyRadiusM;
    status[i] = a.exitIdx < 0 ? STUCK : PENDING;
  }

  const exitLoad = new Float64Array(E);
  const queueWaitSum = new Float64Array(E);
  const queueCount = new Float64Array(E);
  const queueMax = new Float64Array(E);
  const exitFirstT = new Float64Array(E).fill(NaN);
  const exitLastT = new Float64Array(E).fill(NaN);
  const exitOfDoor = new Int32Array(nDoors).fill(-1);
  for (let e = 0; e < E; e++) if (ctx.exitDoor[e]! >= 0) exitOfDoor[ctx.exitDoor[e]!] = e;
  const tokens = new Float64Array(nDoors).fill(1);
  const tokenRate = new Float64Array(nDoors);
  const tokenMax = new Float64Array(nDoors);
  for (let d = 0; d < nDoors; d++) {
    tokenRate[d] = opts.noDoorCap ? 1e9 : ctx.doorCapacity[d]! * params.doorFlow;
    tokenMax[d] = 1 + tokenRate[d]! * dt; // the remainder carries over, so the long-run rate is exactly the capacity
  }
  const doorShut = new Uint8Array(nDoors);
  const nCl = ctx.clusters.length;
  const clusterTimeSum = new Float64Array(nCl);
  const clusterTimeCount = new Float64Array(nCl);
  const clusterExitCounts = Array.from({ length: nCl }, () => new Array<number>(E).fill(0));
  const clusterLast = new Float64Array(nCl).fill(NaN);
  // RES-06: results by the room a person starts in
  const rooms = spacesOf(ctx.grid);
  const nRoom = rooms.count;
  const roomOf = new Int32Array(N);
  const roomPeople = new Float64Array(nRoom);
  const roomOut = new Float64Array(nRoom);
  const roomTimeSum = new Float64Array(nRoom);
  const roomFirst = new Float64Array(nRoom).fill(NaN);
  const roomLast = new Float64Array(nRoom).fill(NaN);
  for (let i = 0; i < N; i++) {
    const sc = agents[i]!.startCell;
    const s = rooms.spaceOf[sc.row * ctx.grid.cols + sc.col] ?? -1;
    roomOf[i] = s;
    if (s >= 0) roomPeople[s] = roomPeople[s]! + 1;
  }
  const kindPeople = new Float64Array(4);
  const kindOut = new Float64Array(4);
  const kindTimeSum = new Float64Array(4);
  const kindLast = new Float64Array(4).fill(NaN);
  const kindSplit = new Float64Array(12); // [kind * 3 + (react, free, delayed)]
  for (let i = 0; i < N; i++) { const k = agents[i]!.kind ?? 0; kindPeople[k] = kindPeople[k]! + 1; }
  const CB = CURVES.bins;
  const binOf = (t: number): number => Math.min(CB - 1, Math.max(0, Math.floor((t / ctx.timeLimitS) * CB)));
  const outHist = new Uint32Array((1 + E + 4 + nCl + nRoom) * CB);
  const doorHist = new Uint32Array(nDoors * CB);
  const clusterSplit = new Float64Array(3 * nCl); // per people area: summed react, free and delayed time of those who got out
  const density = newDensityRecord(rows * cols, N);
  const usageS = new Float32Array(rows * cols);
  const nAsm = ctx.assembly.length;
  const asmCount = new Float64Array(nAsm);
  let asmLast = NaN;
  const speedSum = new Float32Array(rows * cols);
  const speedN = new Float32Array(rows * cols);
  const sampler = opts.noDensity ? null : samplerFor(ctx, N);
  const present = new Uint8Array(N);
  const sampleEvery = Math.max(1, Math.round(CROWD.sampleS / dt));
  const casualtyCells: { x: number; y: number }[] = [];
  const dose = new Float32Array(N);
  const evacuationTimes: number[] = [];
  let casualties = 0;
  let lastCompletion = 0;
  let wallViolations = 0;

  // spatial hash of everyone who is walking
  const nbx = Math.ceil((cols * m) / CUT) + 2;
  const nby = Math.ceil((rows * m) / CUT) + 2;
  const head = new Int32Array(nbx * nby).fill(-1);
  const headStamp = new Int32Array(nbx * nby).fill(-1);
  const nextInBucket = new Int32Array(N);
  // per-person scratch: the neighbours found in the first pass, reused to find the person ahead
  const nbDx = new Float64Array(256);
  const nbDy = new Float64Array(256);
  const nbD = new Float64Array(256);
  const nbL = new Float64Array(256);
  const nbJ = new Int32Array(256);
  const crawlSteps = Math.max(1, Math.floor(CSM.crawlDecideS / dt + 1e-9));
  const touchX = new Float64Array(8);
  const exitsAhead = new Int32Array(E);
  const touchY = new Float64Array(8);
  // where each person was when they last got somewhere (moved `heldMoveM` net), and when
  const heldX = new Float64Array(N).fill(NaN);
  const heldY = new Float64Array(N);
  const heldSince = new Float64Array(N);

  // the nearest each person has come to the exit they are heading for (s of walking), and when: for giving way
  const nearest = new Float64Array(N).fill(Infinity);
  const nearestAt = new Float64Array(N);

  let epochI = 0;
  let epoch = hazards.epochs[0]!;
  let active = 0;
  let pendingCount = 0;
  for (let i = 0; i < N; i++) if (status[i] === PENDING) { active++; pendingCount++; }

  const trace: TraceFrame[] | undefined = opts.trace ? [] : undefined;
  let traceEvery = Math.max(1, Math.round(SIM.traceIntervalS / dt));
  const snapshot = (t: number) => {
    if (!trace) return;
    if (trace.length >= SIM.maxTraceFrames) {
      // a long run: keep every second frame and record half as often from here on, so the preview always reaches the end
      let w = 0;
      for (let k = 0; k < trace.length; k += 2) trace[w++] = trace[k]!;
      trace.length = w;
      traceEvery *= 2;
    }
    const pos = new Float32Array(2 * N);
    const st = new Uint8Array(N);
    for (let i = 0; i < N; i++) { pos[2 * i] = x[i]!; pos[2 * i + 1] = y[i]!; st[i] = status[i] === MOVING && slow[i] ? 2 : status[i]!; }
    trace.push({ t, pos, status: st });
  };

  // ---- what each person knows ----
  // Everybody sets out on the building as they remember it. They learn of a fire, smoke or closed floor when it can be
  // seen from the room they are in, of a shut door when they reach it, and of either from somebody close by who has.
  const { spaceOf } = spacesOf(grid);
  const aware = new Uint8Array(N).fill(hazards.toLearn ? 0 : 1);
  const awareAt = new Float64Array(N).fill(Infinity);
  const shutExit = new Uint8Array(E);
  const foundAt = new Float64Array(N * E).fill(Infinity);
  /** exit e as person i sees it: not known to be shut, and with a way to it */
  const open = (i: number, e: number): boolean => !(shutExit[e] === 1 && foundAt[i * E + e]! < Infinity) && Number.isFinite(fieldAt(fieldsOf(i)[e]!, grid, cell[i]!));
  const setShut = () => {
    doorShut.fill(0);
    for (let e = 0; e < E; e++) {
      shutExit[e] = epoch.blockedExits.has(ctx.exitIds[e]!) ? 1 : 0;
      if (shutExit[e] && ctx.exitDoor[e]! >= 0) doorShut[ctx.exitDoor[e]!] = 1;
    }
    // ENG-12: a door locked from a given time stops everybody from then on
    if (epoch.lockedDoors.size) for (let d = 0; d < nDoors; d++) if (epoch.lockedDoors.has(doorLines[d]!.id)) doorShut[d] = 1;
  };
  setShut();
  // ENG-07: wheelchair users route on fields in which doors narrower than a wheelchair are closed
  const chairNarrow = ctx.narrowForChair;
  const isChair = new Uint8Array(N);
  if (chairNarrow) for (let i = 0; i < N; i++) if (agents[i]!.kind === 3) isChair[i] = 1;
  // ENG-06: fields remade every few seconds with the crowd as it stands (null = the epoch's own fields still serve)
  let dynT: Float32Array[] | null = null;
  let dynTc: Float32Array[] | null = null;
  // the same for those who have not met the hazard: the building as they remember it, with the crowd they can see
  let dynP: Float32Array[] | null = null;
  let dynPc: Float32Array[] | null = null;
  /** the routes person i has in mind, without and with the crowd */
  const mapOf = (i: number): Float32Array[] => (aware[i] ? (isChair[i] && epoch.believedChair ? epoch.believedChair : epoch.believed) : isChair[i] && hazards.plainChair ? hazards.plainChair : hazards.plain);
  const fieldsOf = (i: number): Float32Array[] => (aware[i] ? (isChair[i] && epoch.believedChair ? (dynTc ?? epoch.believedChair) : (dynT ?? epoch.believed)) : isChair[i] && hazards.plainChair ? (dynPc ?? hazards.plainChair) : (dynP ?? hazards.plain));
  // wheelchair users who have no way out a wheelchair can pass, although others standing where they stand do
  let chairBlocked = 0;
  if (chairNarrow) {
    for (let i = 0; i < N; i++) {
      if (!isChair[i] || agents[i]!.exitIdx >= 0) continue;
      const c0 = cell0[i]!;
      if (hazards.plain.some((f) => Number.isFinite(fieldAt(f, grid, c0)))) chairBlocked++;
    }
  }

  // ---- ENG-06: congestion-aware routing ----
  // Density is measured over squares of about a metre and smoothed over time; it slows the routing speed of the floor by
  // the speed-density relation, and the fields are remade. People then head round a jammed inner door instead of
  // walking into it, and exits behind a crowd look further away. Exit changes still go through the hysteresis below.
  const congestion = ROUTE.congestionAware && !opts.staticRouting && !opts.noCongestionRouting;
  const congestionEvery = Math.max(1, Math.round(ROUTE.congestionRefreshS / dt));
  const bk = Math.max(1, Math.round(ROUTE.congestionBlockM / m));
  const bRows = Math.ceil(rows / bk);
  const bCols = Math.ceil(cols / bk);
  const blockCount = new Float32Array(bRows * bCols);
  const blockRho = new Float32Array(bRows * bCols);
  const blockArea = new Float32Array(bRows * bCols);
  // squares within a few seconds' walk of a final exit are left out: the queue at an exit is already weighed by the
  // exit-queue estimate below, and counting it twice would make people abandon an exit too readily
  const nearExit = new Uint8Array(bRows * bCols);
  {
    const T0 = hazards.epochs[0]!.T;
    for (let i = 0; i < rows * cols; i++) {
      if (!grid.walk[i]) continue;
      const b = (((i / cols) | 0) / bk | 0) * bCols + ((i % cols) / bk | 0);
      blockArea[b] = blockArea[b]! + m * m;
      if (congestion) for (const f of T0) if (f[i]! < ROUTE.congestionExitZoneS) { nearExit[b] = 1; break; }
    }
  }
  const builtFactor = new Float32Array(bRows * bCols).fill(1); // the factors the current fields were made with
  const blockFactor = new Float32Array(bRows * bCols);
  const wanted = new Uint8Array(E);
  // per square: which exits' current fields were made with it slowed, and which exits the people in it are heading for
  const masked = E <= 31;
  const builtWith = new Int32Array(bRows * bCols);
  const heading = new Int32Array(bRows * bCols);
  const refreshCongestion = (): void => {
    blockCount.fill(0);
    heading.fill(0);
    wanted.fill(0);
    let unaware = false;
    for (let i = 0; i < N; i++) {
      if (!aware[i] && (status[i] === MOVING || status[i] === PENDING)) unaware = true;
      if (status[i] !== MOVING) continue;
      if (exitIdx[i]! >= 0) wanted[exitIdx[i]!] = 1;
      const c = cell[i]!;
      const b = (((c / cols) | 0) / bk | 0) * bCols + ((c % cols) / bk | 0);
      blockCount[b] = blockCount[b]! + 1;
      if (masked && exitIdx[i]! >= 0) heading[b] = heading[b]! | (1 << exitIdx[i]!);
    }
    let slowed = false;
    let changed = false;
    let dirty = 0; // exits whose fields the change touches
    for (let b = 0; b < blockRho.length; b++) {
      const rho = blockArea[b]! > 0 ? blockCount[b]! / Math.max(blockArea[b]!, 0.25) : 0;
      blockRho[b] = ROUTE.congestionMemory * blockRho[b]! + (1 - ROUTE.congestionMemory) * rho;
      const f = nearExit[b] || blockRho[b]! < ROUTE.congestionMinDensity ? 1 : Math.max(ROUTE.congestionMinFactor, Math.min(1, weidmannSpeed(blockRho[b]!) / WEIDMANN.v0));
      blockFactor[b] = f;
      if (blockFactor[b]! < 1) slowed = true;
      if (Math.abs(blockFactor[b]! - builtFactor[b]!) > ROUTE.congestionRebuildChange) { changed = true; dirty |= heading[b]! | builtWith[b]!; }
    }
    if (!slowed) { dynT = null; dynTc = null; dynP = null; dynPc = null; builtFactor.fill(1); builtWith.fill(0); return; }
    // the fields are remade only when the crowd picture has changed enough to matter, and only for exits someone is
    // heading to whose routes the change touches (the people in a changed square are heading there, or its field was
    // made with that square slowed)
    if (!changed && dynT) return;
    const redo = (e: number): boolean => wanted[e] === 1 && (!masked || !dynT || ((dirty >> e) & 1) === 1);
    builtFactor.set(blockFactor);
    if (masked) for (let b = 0; b < builtWith.length; b++) {
      let mk = builtWith[b]!;
      for (let e = 0; e < E; e++) if (redo(e)) mk = blockFactor[b]! < 1 ? mk | (1 << e) : mk & ~(1 << e);
      builtWith[b] = mk;
    }
    const slowedBy = (speed: Float32Array): Float32Array => {
      const sp = speed.slice();
      for (let i = 0; i < sp.length; i++) {
        const f = blockFactor[(((i / cols) | 0) / bk | 0) * bCols + ((i % cols) / bk | 0)]!;
        if (f < 1) sp[i] = sp[i]! * f;
      }
      return sp;
    };
    if (unaware) {
      const sp = slowedBy(hazards.plainSpeed);
      const { plain, plainChair, plainChairDoors: cd } = hazards;
      const prevP = dynP;
      const prevPc = dynPc;
      const nextP = ctx.exitIds.map((id, e) => (redo(e) ? exitField(grid, id, grid.walk, sp, grid.links, grid.diag, ROUTE.congestionScheme) : (prevP?.[e] ?? plain[e]!)));
      dynPc = plainChair && cd
        ? ctx.exitIds.map((id, e) => (redo(e) && !cd.narrowExits.has(id) ? exitField(grid, id, grid.walk, sp, cd.links, cd.diag, ROUTE.congestionScheme) : (prevPc?.[e] ?? plainChair[e]!)))
        : null;
      dynP = nextP;
    }
    const sp = slowedBy(epoch.speed);
    const prev = dynT;
    dynT = ctx.exitIds.map((id, e) => (epoch.blockedExits.has(id) ? epoch.believed[e]! : redo(e) ? exitField(grid, id, epoch.walk, sp, epoch.links, epoch.diag, ROUTE.congestionScheme) : (prev?.[e] ?? epoch.believed[e]!)));
    const cl = epoch.chairLinks;
    const prevC = dynTc;
    dynTc = epoch.Tchair && cl
      ? ctx.exitIds.map((id, e) => (epoch.blockedExits.has(id) || epoch.narrowExits?.has(id) ? epoch.believedChair![e]! : redo(e) ? exitField(grid, id, epoch.walk, sp, cl.links, cl.diag, ROUTE.congestionScheme) : (prevC?.[e] ?? epoch.believedChair![e]!)))
      : null;
  };

  // ---- choosing a way out ----
  // One decision, taken when a person sets off, when what they know changes, when they get nowhere, and every couple of
  // seconds by those who keep looking about. They compare the exits they know of by the time they expect each to take.
  const dynamic = !opts.staticRouting && E > 1;
  const nextThink = new Float64Array(N);
  const changes = new Uint8Array(N);
  const queueEst = new Float64Array(E);
  const enRoute = new Float64Array(E);
  const waiting = new Float64Array(E);
  let lastTick = -Infinity;
  for (let i = 0; i < N; i++) nextThink[i] = startT[i]! + ((i * 0.6180339887) % 1) * ROUTE.thinkIntervalS;
  // the room each exit is in: its queue can be seen from there and from nowhere else
  const exitRoom = ctx.exitIds.map((_, e) => {
    const l = doorLines[ctx.exitDoor[e]!];
    if (!l) return -1;
    for (let d = 0.2; d <= 1; d += 0.1) {
      const c = cellOfPoint(grid, (l.ax + l.bx) / 2 - d * l.nx, (l.ay + l.by) / 2 - d * l.ny);
      const q = c ? spaceOf[c.row * cols + c.col]! : -1;
      if (q >= 0) return q;
    }
    return -1;
  });
  /**
   * The time (s) person i expects to need by exit e: the walk as they judge it, at their own pace, or the queue if that
   * takes longer and they can see it. (The people in it go on leaving while this person walks over.)
   */
  const expected = (i: number, e: number): number => {
    const tt = fieldAt(fieldsOf(i)[e]!, grid, cell[i]!);
    if (!Number.isFinite(tt)) return Infinity;
    const walk = tt * agents[i]!.perceive[e]! * (WEIDMANN.v0 / free[i]!);
    return tt <= ROUTE.viewTimeS && exitRoom[e] === spaceOf[cell[i]!] ? Math.max(walk, queueEst[e]!) : walk;
  };
  /**
   * Settle on an exit. `against`: the exit the people in the way are making for, when this person is held up by them, and
   * `worth`: how much longer that way may take and still be taken.
   */
  const decide = (i: number, t: number, against = -1, worth = 0): void => {
    const cur = exitIdx[i]!;
    const here = cur >= 0 && open(i, cur) ? expected(i, cur) : Infinity;
    const lost = here === Infinity; // the way they had in mind is gone: any way will do
    const habit = agents[i]!.habit === true && ctx.everyday;
    let best = -1;
    let bestV = Infinity;
    for (let round = habit && lost ? 0 : 1; round < 2 && best < 0; round++) {
      for (let e = 0; e < E; e++) {
        if (e === cur || (against >= 0 && e !== against) || (round === 0 && ctx.everyday![e] === 0) || !open(i, e)) continue;
        const v = expected(i, e) + (lost ? 0 : ROUTE.switchPenaltyS);
        if (v < bestV) { bestV = v; best = e; }
      }
    }
    if (lost) {
      if (best >= 0) exitIdx[i] = best;
      else if (epoch.escape && epoch.escape[cell[i]!]! < Infinity) exitIdx[i] = Math.max(0, cur); // out of the closed floor first
      else {
        exitIdx[i] = -1;
        if (status[i] === PENDING) pendingCount--;
        if (status[i] === MOVING || status[i] === PENDING) active--;
        status[i] = STUCK;
      }
    } else {
      if (best < 0 || (against < 0 && changes[i]! >= ROUTE.maxSwitches)) return;
      const clearGain = bestV < here * (1 - ROUTE.switchMargin) && here - bestV >= ROUTE.switchMinGainS;
      if (against >= 0 ? bestV - here > worth : !clearGain) return;
      exitIdx[i] = best;
      if (against >= 0) nextThink[i] = Infinity; // and does not turn back into the same people
      else changes[i] = changes[i]! + 1;
    }
    nearest[i] = Infinity;
    nearestAt[i] = t;
  };
  /** person i finds out about the fire or the closed floor */
  const learn = (i: number, t: number): void => { aware[i] = 1; awareAt[i] = t; };

  // ---- route direction ----
  let gX = 0;
  let gY = 0;
  /** Downhill direction of the route field at one cell, using only neighbours that are not behind a wall. False at a flat spot. */
  const descent = (T: Float32Array, c: number): boolean => {
    const tc = T[c]!;
    if (!(tc < Infinity)) return false;
    const col = c % cols;
    const l = links[c]!;
    const te = col < cols - 1 && !(l & 1) ? T[c + 1]! : Infinity;
    const tw = col > 0 && !(links[c - 1]! & 1) ? T[c - 1]! : Infinity;
    const tn = c + cols < rows * cols && !(l & 2) ? T[c + cols]! : Infinity;
    const ts = c >= cols && !(links[c - cols]! & 2) ? T[c - cols]! : Infinity;
    let dx: number;
    let dy: number;
    if (te < Infinity && tw < Infinity) dx = (tw - te) / 2;
    else if (te < Infinity) dx = Math.max(0, tc - te);
    else if (tw < Infinity) dx = Math.min(0, tw - tc);
    else dx = 0;
    if (tn < Infinity && ts < Infinity) dy = (ts - tn) / 2;
    else if (tn < Infinity) dy = Math.max(0, tc - tn);
    else if (ts < Infinity) dy = Math.min(0, ts - tc);
    else dy = 0;
    const len = hyp(dx, dy);
    if (len < 1e-9) return false;
    gX = dx / len;
    gY = dy / len;
    return true;
  };
  let dirX = 0;
  let dirY = 0;
  /** Route direction at a point: the downhill directions of the four nearest cell centres, blended (never across a wall). */
  const routeDir = (T: Float32Array, px: number, py: number, c: number): boolean => {
    const row = (c / cols) | 0;
    const col = c - row * cols;
    const fx = (px - grid.originX) / m - (col + 0.5);
    const fy = (py - grid.originY) / m - (row + 0.5);
    const sc = fx >= 0 ? 1 : -1;
    const sr = fy >= 0 ? 1 : -1;
    const wx = Math.abs(fx);
    const wy = Math.abs(fy);
    let sx = 0;
    let sy = 0;
    let got = false;
    if (epoch.walk[c] && descent(T, c)) { const w = (1 - wx) * (1 - wy); sx += gX * w; sy += gY * w; got = true; }
    const c2 = col + sc;
    const r2 = row + sr;
    const hOk = c2 >= 0 && c2 < cols && !(links[sc > 0 ? c : c - 1]! & 1);
    const vOk = r2 >= 0 && r2 < rows && !(links[sr > 0 ? c : c - cols]! & 2);
    const ch = c + sc;
    const cv = c + sr * cols;
    if (hOk && epoch.walk[ch] && descent(T, ch)) { const w = wx * (1 - wy); sx += gX * w; sy += gY * w; got = true; }
    if (vOk && epoch.walk[cv] && descent(T, cv)) { const w = (1 - wx) * wy; sx += gX * w; sy += gY * w; got = true; }
    if (hOk && vOk) {
      const cd = cv + sc;
      const viaH = !(links[sr > 0 ? ch : ch - cols]! & 2);
      const viaV = !(links[sc > 0 ? cv : cv - 1]! & 1);
      if ((viaH || viaV) && epoch.walk[cd] && descent(T, cd)) { const w = wx * wy; sx += gX * w; sy += gY * w; got = true; }
    }
    if (got) {
      const len = hyp(sx, sy);
      if (len > 1e-6) { dirX = sx / len; dirY = sy / len; return true; }
    }
    // flat spot, or standing in a cell the field does not cover (the sliver of a cell beside a wall): head for the best cell nearby
    let best = -1;
    let bt = Infinity;
    for (let dr = -1; dr <= 1; dr++)
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const rr = row + dr;
        const cc = col + dc;
        if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
        const nb = rr * cols + cc;
        if (!epoch.walk[nb] || !(T[nb]! < bt)) continue;
        if (moveBlocked(solid, px, py, grid.originX + (cc + 0.5) * m, grid.originY + (rr + 0.5) * m)) continue;
        bt = T[nb]!;
        best = nb;
      }
    if (best < 0 || !(bt < (T[c]! < Infinity && epoch.walk[c] ? T[c]! : Infinity))) return false;
    const tx = grid.originX + ((best % cols) + 0.5) * m - px;
    const ty = grid.originY + (((best / cols) | 0) + 0.5) * m - py;
    const len = hyp(tx, ty) || 1;
    dirX = tx / len;
    dirY = ty / len;
    return true;
  };

  const leave = (i: number, e: number, when: number): void => {
    status[i] = OUT;
    exitUsed[i] = e;
    active--;
    evacuationTimes.push(when);
    if (when > lastCompletion) lastCompletion = when;
    exitLoad[e] = exitLoad[e]! + 1;
    if (!(exitFirstT[e]! <= when)) exitFirstT[e] = when;
    if (!(exitLastT[e]! >= when)) exitLastT[e] = when;
    // the three parts of this person's time: waiting to react, walking freely, delayed by others (they sum to `when`)
    // "Free" is what the walk to this exit would have taken with nobody in the way: the route time from where the
    // person started, at their own walking speed. Everything beyond that, once they had set off, is delay.
    const react = Math.min(when, startT[i]!);
    const route = fieldAt((isChair[i] && hazards.epochs[0]!.Tchair ? hazards.epochs[0]!.Tchair : hazards.epochs[0]!.T)[e]!, grid, cell0[i]!);
    const nominal = Number.isFinite(route) ? route * (WEIDMANN.v0 / free[i]!) : Infinity;
    const free1 = Math.min(nominal, Math.max(0, when - react));
    tlReact[i] = react;
    tlFree[i] = free1;
    tlDelayed[i] = when - react - free1;
    if (nAsm > 0) {
      // ENG-10: from the exit to the nearest assembly area, in a straight line at the person's own speed
      const dl = doorLines[ctx.exitDoor[e]!];
      const ox = dl ? (dl.ax + dl.bx) / 2 : x[i]!;
      const oy = dl ? (dl.ay + dl.by) / 2 : y[i]!;
      let best = 0;
      let bd = Infinity;
      for (let k = 0; k < nAsm; k++) { const a = ctx.assembly[k]!; const d = hyp(a.x - ox, a.y - oy); if (d < bd) { bd = d; best = k; } }
      const arrive = when + bd / Math.max(0.1, free[i]!);
      asmCount[best] = asmCount[best]! + 1;
      if (!(asmLast >= arrive)) asmLast = arrive;
    }
    const kd = agents[i]!.kind ?? 0;
    kindSplit[3 * kd] = kindSplit[3 * kd]! + react;
    kindSplit[3 * kd + 1] = kindSplit[3 * kd + 1]! + free1;
    kindSplit[3 * kd + 2] = kindSplit[3 * kd + 2]! + (when - react - free1);
    {
      const b = binOf(when);
      outHist[b] = outHist[b]! + 1;
      outHist[(1 + e) * CB + b] = outHist[(1 + e) * CB + b]! + 1;
      outHist[(1 + E + kd) * CB + b] = outHist[(1 + E + kd) * CB + b]! + 1;
      const cb = (1 + E + 4 + agents[i]!.clusterIdx) * CB + b;
      outHist[cb] = outHist[cb]! + 1;
      if (roomOf[i]! >= 0) { const rb = (1 + E + 4 + nCl + roomOf[i]!) * CB + b; outHist[rb] = outHist[rb]! + 1; }
    }
    kindOut[kd] = kindOut[kd]! + 1;
    kindTimeSum[kd] = kindTimeSum[kd]! + when;
    if (!(kindLast[kd]! >= when)) kindLast[kd] = when;
    const cl = agents[i]!.clusterIdx;
    if (!(clusterLast[cl]! >= when)) clusterLast[cl] = when;
    const rm = roomOf[i]!;
    if (rm >= 0) {
      roomOut[rm] = roomOut[rm]! + 1;
      roomTimeSum[rm] = roomTimeSum[rm]! + when;
      if (!(roomFirst[rm]! <= when)) roomFirst[rm] = when;
      if (!(roomLast[rm]! >= when)) roomLast[rm] = when;
    }
    const k3 = 3 * cl;
    clusterSplit[k3] = clusterSplit[k3]! + react;
    clusterSplit[k3 + 1] = clusterSplit[k3 + 1]! + free1;
    clusterSplit[k3 + 2] = clusterSplit[k3 + 2]! + (when - react - free1);
    // one meaning of "waiting" everywhere: the time this person lost to other people, the same as `delayed` above, so the
    // averages of the exits add up to the average of everybody
    const wait = when - react - free1;
    queueWaitSum[e] = queueWaitSum[e]! + wait;
    queueCount[e] = queueCount[e]! + 1;
    if (wait > queueMax[e]!) queueMax[e] = wait;
    const ci = agents[i]!.clusterIdx;
    clusterTimeSum[ci] = clusterTimeSum[ci]! + when;
    clusterTimeCount[ci] = clusterTimeCount[ci]! + 1;
    clusterExitCounts[ci]![e] = clusterExitCounts[ci]![e]! + 1;
  };

  // deadlock watchdog
  const refX = new Float64Array(N);
  const refY = new Float64Array(N);
  let quietWindows = 0;
  let exitsThisWindow = 0;
  const windowSteps = Math.max(1, Math.round(CSM.deadlockWindowS / 3 / dt));

  const maxSteps = Math.ceil(ctx.timeLimitS / dt);
  let gaveUp = false;
  let step = 0;
  snapshot(0);
  while (active > 0 && step < maxSteps) {
    step++;
    const t = step * dt;

    // ---- epoch change: re-route walkers ----
    const ei = epochIndexAt(hazards, t);
    if (ei !== epochI) {
      epochI = ei;
      epoch = hazards.epochs[ei]!;
      dynT = null;
      dynTc = null;
      setShut();
      for (let i = 0; i < N; i++) if (status[i] === MOVING && !(exitIdx[i]! >= 0 && open(i, exitIdx[i]!))) decide(i, t);
    }

    // ---- hazards: anyone caught in an active hazard zone is a casualty ----
    if (hazards.zones.length > 0 || hazards.fires.length > 0) {
      for (let i = 0; i < N; i++) {
        const s = status[i]!;
        if (s === OUT || s === DEAD) continue;
        let dead = inHazard(hazards, x[i]!, y[i]!, cell[i]!, t);
        if (!dead && hazards.zones.length > 0) {
          const zr = zoneDoseRate(hazards, cell[i]!, t);
          if (zr > 0) {
            dose[i] = dose[i]! + zr * dt;
            if (dose[i]! >= 1) dead = true;
            else if (s === PENDING && startT[i]! > t + FIRE.cueDelayS) startT[i] = t + FIRE.cueDelayS; // nobody waits out a countdown in a place that is killing them
          }
        }
        if (!dead && hazards.fires.length > 0) {
          dose[i] = dose[i]! + fireDoseRate(hazards.fires, cell[i]!, t) * dt;
          if (dose[i]! >= 1) dead = true;
        }
        if (dead) {
          if (s === PENDING || s === MOVING) active--;
          if (s === PENDING) pendingCount--;
          status[i] = DEAD;
          casualties++;
          casualtyCells.push({ x: x[i]!, y: y[i]! });
        }
      }
    }

    // ---- release people whose pre-movement time has elapsed ----
    if (pendingCount > 0) {
      for (let i = 0; i < N; i++) {
        if (status[i] === PENDING && startT[i]! <= t) {
          status[i] = MOVING;
          pendingCount--;
          lastStep[i] = step - 1;
          nextStep[i] = step;
          ex[i] = 0;
          ey[i] = 0;
          const q = spaceOf[cell[i]!]!;
          if (!aware[i] && q >= 0 && t >= hazards.seenFrom[q]!) learn(i, t);
          if (!open(i, exitIdx[i]!)) decide(i, t);
        }
      }
    }

    // ---- once a second: how long is each exit's queue, as seen by someone close enough to look? ----
    if (dynamic && t - lastTick >= 1) {
      lastTick = t;
      enRoute.fill(0);
      waiting.fill(0);
      for (let i = 0; i < N; i++) {
        if (status[i] !== MOVING) continue;
        const e = exitIdx[i]!;
        if (e < 0) continue;
        if (slow[i]) waiting[e] = waiting[e]! + 1;
        else if (fieldAt(fieldsOf(i)[e]!, grid, cell[i]!) <= ROUTE.viewTimeS) enRoute[e] = enRoute[e]! + 1;
      }
      for (let e = 0; e < E; e++) queueEst[e] = (waiting[e]! + ROUTE.enRouteWeight * enRoute[e]!) / ctx.capacity[e]!;
    }

    // ---- door capacity: one token per person, refilled at the SFPE rate ----
    for (let d = 0; d < nDoors; d++) tokens[d] = Math.min(tokenMax[d]!, tokens[d]! + tokenRate[d]! * dt);

    // ---- spatial hash ----
    for (let i = 0; i < N; i++) {
      if (status[i] !== MOVING) continue;
      const bx = Math.min(nbx - 1, Math.max(0, Math.floor((x[i]! - grid.originX) / CUT) + 1));
      const by = Math.min(nby - 1, Math.max(0, Math.floor((y[i]! - grid.originY) / CUT) + 1));
      const b = by * nbx + bx;
      if (headStamp[b] !== step) { headStamp[b] = step; head[b] = -1; }
      nextInBucket[i] = head[b]!;
      head[b] = i;
    }

    // ---- move everyone who is walking (in a rotating order, so nobody is always served first at a door) ----
    const rot = N > 0 ? (step * 7919) % N : 0;
    for (let n0 = 0; n0 < N; n0++) {
      const i = n0 + rot < N ? n0 + rot : n0 + rot - N;
      if (status[i] !== MOVING) continue;
      // someone crawling along inside a queue re-decides three times a second instead of ten (a human reaction time, and
      // most of the cost of a very large crowd). They are still an obstacle to others and still count as queueing.
      if (nextStep[i]! > step) continue;
      const dti = (step - lastStep[i]!) * dt;
      lastStep[i] = step;
      const px = x[i]!;
      const py = y[i]!;
      const ci = cell[i]!;
      const ri = radius[i]!;

      let e = exitIdx[i]!;
      const room = spaceOf[ci]!;
      if (!aware[i] && room >= 0 && t >= hazards.seenFrom[room]!) { learn(i, t); if (!open(i, e)) decide(i, t); }
      if (status[i] !== MOVING) continue;
      if (dynamic && agents[i]!.replans && t >= nextThink[i]!) {
        nextThink[i] = t + ROUTE.thinkIntervalS;
        if (fieldAt(fieldsOf(i)[exitIdx[i]!]!, grid, ci) > ROUTE.commitTimeS) decide(i, t);
        if (status[i] !== MOVING) continue; // cut off from every exit
      }
      e = exitIdx[i]!;
      const T = fieldsOf(i)[e]!;

      // -- where do I want to go? --
      let haveDir = false;
      const dl = doorLines[ctx.exitDoor[e]!];
      if (dl) {
        // close to my exit: walk straight at the opening and on through it
        const ux = dl.bx - dl.ax;
        const uy = dl.by - dl.ay;
        const len = hyp(ux, uy) || 1e-9;
        const along = ((px - dl.ax) * ux + (py - dl.ay) * uy) / len;
        const perp = (px - dl.ax) * dl.nx + (py - dl.ay) * dl.ny; // negative = inside the building
        if (perp <= 0.05 && perp > -CSM.exitAimM && along > -CSM.exitAimM && along < len + CSM.exitAimM) {
          const inset = Math.min(ri + 0.05, len / 2 - 0.02);
          const a2 = Math.min(len - inset, Math.max(inset, along));
          const qx = dl.ax + (ux / len) * a2;
          const qy = dl.ay + (uy / len) * a2;
          if (!moveBlocked(solid, px, py, qx - dl.nx * 0.01, qy - dl.ny * 0.01)) {
            const tx = qx + dl.nx * 0.4 - px;
            const ty = qy + dl.ny * 0.4 - py;
            const tl = hyp(tx, ty) || 1;
            dirX = tx / tl;
            dirY = ty / tl;
            haveDir = true;
          }
        }
      }
      if (!haveDir && !epoch.walk[ci] && epoch.escape && epoch.escape[ci]! < Infinity && descent(epoch.escape, ci)) {
        // caught inside a closed zone: walk out of it by the shortest way
        dirX = gX;
        dirY = gY;
        haveDir = true;
      }
      if (!haveDir) haveDir = routeDir(T, px, py, ci);
      if (!haveDir) {
        // no way forward from here right now
        lostT[i] = lostT[i]! + dti;
        delayCell[ci] = delayCell[ci]! + dti;
        velX[i] = 0;
        velY[i] = 0;
        stall[i] = stall[i]! + dti;
        if (stall[i]! > 5) {
          if (!open(i, e)) decide(i, t);
          stall[i] = 0;
        }
        continue;
      }
      const d0x = dirX;
      const d0y = dirY;

      // -- neighbours: steer away, count density, remember them for the spacing rule --
      // Whoever is walking the same way only steers a person to one side of their route, never back along it (Xu et al.
      // 2019, section 3.2). With the full push, eight times the pull of the exit at contact, people in a queue turned
      // round and paced to and fro (found 22 December 2026: in a full classroom half of all steps were wasted like that).
      // Two cases keep the full push, because there somebody does step back: a person coming the other way, and a gap with
      // no room for two, such as between rows of seats, where one has to let the other go first.
      const bx = Math.min(nbx - 1, Math.max(0, Math.floor((px - grid.originX) / CUT) + 1));
      const by = Math.min(nby - 1, Math.max(0, Math.floor((py - grid.originY) / CUT) + 1));
      let nAll = 0;
      let cnt = 0;
      let repX = 0;
      let repY = 0;
      let narrow = -1; // no room here for two to pass: looked up when somebody is close enough for it to matter
      let pushX = 0;
      let pushY = 0;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const xx = bx + ox;
          const yy = by + oy;
          if (xx < 0 || yy < 0 || xx >= nbx || yy >= nby) continue;
          const b = yy * nbx + xx;
          if (headStamp[b] !== step) continue;
          for (let j = head[b]!; j >= 0; j = nextInBucket[j]!) {
            if (j === i || status[j] !== MOVING) continue;
            const ddx = x[j]! - px;
            const ddy = y[j]! - py;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 > CUT2) continue;
            if (d2 <= rad2) nAll++;
            const d = Math.sqrt(d2);
            const lij = ri + radius[j]!;
            const gap = d - lij;
            if (gap < CSM.repulsionCutoffM) {
              let ux: number;
              let uy: number;
              if (d > 1e-6) { ux = ddx / d; uy = ddy / d; }
              else { const a = i * 2.399963; ux = dcos(a); uy = dsin(a); }
              const w = CSM.neighbourStrength * fastExp(-Math.max(gap, -0.2) / CSM.neighbourRangeM);
              const oncoming = ex[j]! * d0x + ey[j]! * d0y < -0.3;
              if (narrow < 0) narrow = squeezed(px, py) ? 1 : 0;
              if (oncoming || narrow === 1) { repX -= w * ux; repY -= w * uy; }
              else {
                const side = w * (uy * d0x - ux * d0y); // the part of the push across the route
                repX += side * d0y;
                repY -= side * d0x;
              }
              // two people face to face would both stop: each steers to their own left and they pass
              if (oncoming && ux * d0x + uy * d0y > 0.5) {
                repX += w * CSM.headOnBias * -d0y;
                repY += w * CSM.headOnBias * d0x;
              }
              if (gap < 0) { pushX -= ux * -gap * 0.5; pushY -= uy * -gap * 0.5; }
            }
            if (cnt < 256) { nbDx[cnt] = ddx; nbDy[cnt] = ddy; nbD[cnt] = d; nbL[cnt] = lij; nbJ[cnt] = j; cnt++; }
          }
        }

      // -- finding out: that the exit is shut, by reaching it, and anything somebody close by already knows --
      if (shutExit[e] || !aware[i]) {
        let shut = shutExit[e] === 1 && T[ci]! <= KNOWLEDGE.shutSeenS;
        let told = false;
        for (let k = 0; k < cnt; k++) {
          if (nbD[k]! >= KNOWLEDGE.tellM) continue;
          const j = nbJ[k]!;
          if (shutExit[e] && t - foundAt[j * E + e]! >= KNOWLEDGE.tellAfterS) shut = true;
          if (!aware[i] && t - awareAt[j]! >= KNOWLEDGE.tellAfterS) told = true;
        }
        if (told) learn(i, t);
        if (shut) foundAt[i * E + e] = t;
        if ((shut || told) && !open(i, e)) { decide(i, t); continue; }
      }

      // -- getting nowhere: the people in the way are heading for another exit --
      // Two parties meet between two rows of benches, or somebody tries to cross a stream of people. Real people sort it
      // out: the one with the shorter way round turns back, or whoever has already lost more time than that costs.
      if (E > 1) {
        const left = fieldAt(mapOf(i)[e]!, grid, ci);
        if (left < nearest[i]! - 0.5) { nearest[i] = left; nearestAt[i] = t; }
        else if (left > ROUTE.commitTimeS && t - nearestAt[i]! > CSM.heldUpS) {
          exitsAhead.fill(0);
          let facing = -1;
          for (let k = 0; k < cnt; k++) {
            const to = exitIdx[nbJ[k]!]!;
            if (to >= 0 && nbD[k]! < CSM.streamM && nbDx[k]! * d0x + nbDy[k]! * d0y > 0.3 * nbD[k]!) {
              exitsAhead[to] = exitsAhead[to]! + 1;
              if (to !== e && (facing < 0 || nbD[k]! < nbD[facing]!)) facing = k;
            }
          }
          let most = -1;
          for (let k = 0; k < E; k++) if (k !== e && (most < 0 || exitsAhead[k]! > exitsAhead[most]!)) most = k;
          if (exitsAhead[most]! > 0 && exitsAhead[most]! >= 2 * exitsAhead[e]!) {
            const j = nbJ[facing]!;
            const theirs = open(j, e) ? expected(j, e) - expected(j, exitIdx[j]!) : Infinity;
            decide(i, t, most, Math.max(t - nearestAt[i]!, Math.min(theirs, ROUTE.viewTimeS)));
            if (exitIdx[i] !== e) continue;
          }
        }
      }

      // -- walls: steer away from the faces that are close --
      const sb = Math.floor((py - solid.by0) / solid.bsize) * solid.bcols + Math.floor((px - solid.bx0) / solid.bsize);
      const k0 = sb >= 0 && sb < solid.bcols * solid.brows ? solid.start[sb]! : 0;
      const k1 = sb >= 0 && sb < solid.bcols * solid.brows ? solid.start[sb + 1]! : 0;
      let wallAheadV = Infinity;
      let wRepX = 0;
      let wRepY = 0;
      let nTouch = 0; // walls this person stands against
      for (let k = k0; k < k1; k++) {
        const q = 4 * solid.items[k]!;
        const x0 = SE[q]!;
        const y0 = SE[q + 1]!;
        const sx = SE[q + 2]! - x0;
        const sy = SE[q + 3]! - y0;
        const l2 = sx * sx + sy * sy;
        let tt = l2 > 0 ? ((px - x0) * sx + (py - y0) * sy) / l2 : 0;
        tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
        const wx = x0 + tt * sx - px;
        const wy = y0 + tt * sy - py;
        const dw = hyp(wx, wy);
        if (dw > rw + 0.45) continue;
        const ux = dw > 1e-6 ? wx / dw : 0;
        const uy = dw > 1e-6 ? wy / dw : 0;
        const w = CSM.wallStrength * fastExp(-Math.max(dw - rw, -0.1) / CSM.wallRangeM);
        wRepX -= w * ux;
        wRepY -= w * uy;
        if (dw < rw + CSM.wallTouchM && dw > 1e-6 && nTouch < 8) { touchX[nTouch] = ux; touchY[nTouch++] = uy; }
      }
      // Wedged for a while (a gap narrower than a body, a tight corner): sidle on along the route, slowly, without being
      // pushed around by the walls. Walls still cannot be crossed.
      if (stall[i]! > CSM.stallWiggleAfterS && nAll < 4) squeezeUntil[i] = t + 3;
      const squeeze = t < squeezeUntil[i]!;
      if (!squeeze) {
        if (narrow === 1) { repX += wRepX; repY += wRepY; }
        else {
          // a wall, too, only turns a person along it
          const side = wRepY * d0x - wRepX * d0y;
          repX -= side * d0y;
          repY += side * d0x;
        }
      }

      // -- heading: route direction plus steering, turned towards gradually --
      let tx = d0x + repX;
      let ty = d0y + repY;
      // Somebody against a wall walks along it: the neighbour on their other side cannot turn them into it. Without this
      // two people could hold each other beside a door until something else moved them (found 22 December 2026).
      for (let k = 0; k < nTouch; k++) {
        const into = tx * touchX[k]! + ty * touchY[k]!;
        if (into > 0) { tx -= into * touchX[k]!; ty -= into * touchY[k]!; }
      }
      let tl = hyp(tx, ty);
      if (tl < 1e-6) { tx = d0x; ty = d0y; tl = 1; }
      tx /= tl;
      ty /= tl;
      if (stall[i]! > CSM.stallWiggleAfterS && !squeeze) {
        // boxed in for a while: try a step to one side (the side alternates)
        const sgn = ((i + Math.floor(t / 2)) & 1) === 0 ? 1 : -1;
        const c = dcos(0.9 * sgn);
        const s = dsin(0.9 * sgn);
        const rx = tx * c - ty * s;
        ty = tx * s + ty * c;
        tx = rx;
      }
      let hx = ex[i]!;
      let hy = ey[i]!;
      if (hx === 0 && hy === 0) { hx = tx; hy = ty; }
      else {
        hx += relax * (tx - hx);
        hy += relax * (ty - hy);
        const hl = hyp(hx, hy);
        if (hl < 1e-6) { hx = tx; hy = ty; } else { hx /= hl; hy /= hl; }
      }
      ex[i] = hx;
      ey[i] = hy;

      // -- speed: never closer than the time gap to whoever is ahead --
      const vClear = hazards.fires.length > 0 ? speedInSmoke(hazards.fires, ci, t, free[i]!) : free[i]!;
      const vFree = vClear * (grid.speedFactor ? grid.speedFactor[ci]! : 1) * (epoch.slow ? epoch.slow[ci]! : 1);
      let v = vFree;
      for (let k = 0; k < cnt; k++) {
        const along = nbDx[k]! * hx + nbDy[k]! * hy;
        if (along <= 0) continue;
        const lat = Math.abs(nbDy[k]! * hx - nbDx[k]! * hy);
        if (lat > nbL[k]! * CSM.aheadWidthFactor) continue;
        const vv = (nbD[k]! - nbL[k]!) / Tgap;
        if (vv < v) v = vv;
      }
      for (let k = k0; k < k1; k++) {
        const q = 4 * solid.items[k]!;
        const x0 = SE[q]!;
        const y0 = SE[q + 1]!;
        const sx = SE[q + 2]! - x0;
        const sy = SE[q + 3]! - y0;
        const l2 = sx * sx + sy * sy;
        let tt = l2 > 0 ? ((px - x0) * sx + (py - y0) * sy) / l2 : 0;
        tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
        const wx = x0 + tt * sx - px;
        const wy = y0 + tt * sy - py;
        const along = wx * hx + wy * hy;
        if (along <= 0) continue;
        if (Math.abs(wy * hx - wx * hy) > rw) continue;
        const vv = (hyp(wx, wy) - rw) / Tgap;
        if (vv < wallAheadV) wallAheadV = vv;
      }
      if (squeeze) v = Math.min(v, vFree * CSM.squeezeFactor);
      else if (wallAheadV < v) v = wallAheadV;
      if (v < 0) v = 0;

      // -- step --
      let nx = px + hx * v * dti;
      let ny = py + hy * v * dti;
      if (pushX !== 0 || pushY !== 0) {
        const pl = hyp(pushX, pushY);
        const cap = pl > 0.05 ? 0.05 / pl : 1;
        nx += pushX * cap;
        ny += pushY * cap;
      }
      // A body cannot sink into a wall: the centre stays its clearance away from the nearest wall face, however hard
      // the crowd pushes (ENG-07). Not in a gap narrower than a body, where a person sidles through instead.
      if (!grid.tight[ci]) {
        const clear = wallClear[i]!;
        for (let pass = 0; pass < 2; pass++) {
          const dwall = nearestSolid(solid, nx, ny, nearPt);
          if (!(dwall < clear) || dwall < 1e-6) break;
          const k = (clear - dwall) / dwall;
          nx += (nx - nearPt.x) * k;
          ny += (ny - nearPt.y) * k;
        }
      }
      let moved = true;
      if (moveBlocked(solid, px, py, nx, ny)) {
        // slide along whichever axis is free
        if (!moveBlocked(solid, px, py, nx, py)) ny = py;
        else if (!moveBlocked(solid, px, py, px, ny)) nx = px;
        else moved = false;
      }
      let outVia = -1;
      let outFrac = 1;
      let nearDoor = false;
      if (nDoors > 0) {
        const db = Math.floor((py - grid.doorIndex.by0) / grid.doorIndex.bsize) * grid.doorIndex.bcols + Math.floor((px - grid.doorIndex.bx0) / grid.doorIndex.bsize);
        if (db >= 0 && db < grid.doorIndex.bcols * grid.doorIndex.brows) {
          nearDoor = grid.doorIndex.start[db + 1]! > grid.doorIndex.start[db]!;
          if (moved)
          for (let k = grid.doorIndex.start[db]!; k < grid.doorIndex.start[db + 1]!; k++) {
            const d = grid.doorIndex.items[k]!;
            const L = doorLines[d]!;
            if (!segmentsCross(px, py, nx, ny, L.ax, L.ay, L.bx, L.by)) continue;
            if (doorShut[d] && !aware[i]) learn(i, t); // a locked inner door
            if (doorShut[d] || tokens[d]! < 1 || (isChair[i] && chairNarrow && chairNarrow[d])) { moved = false; break; }
            tokens[d] = tokens[d]! - 1;
            { const db2 = d * CB + binOf(t); doorHist[db2] = doorHist[db2]! + 1; }
            const xe = exitOfDoor[d]!;
            if (xe >= 0) {
              const s0 = (px - L.ax) * L.nx + (py - L.ay) * L.ny;
              const s1 = (nx - L.ax) * L.nx + (ny - L.ay) * L.ny;
              if (s1 > s0) { outVia = xe; outFrac = s1 - s0 > 1e-9 ? Math.min(1, Math.max(0, -s0 / (s1 - s0))) : 1; }
            }
            break;
          }
        }
      }
      if (outVia >= 0) {
        x[i] = nx;
        y[i] = ny;
        exitIdx[i] = outVia;
        leave(i, outVia, t - dti + outFrac * dti);
        exitsThisWindow++;
        continue;
      }
      if (moved) {
        const nc = cellOfPoint(grid, nx, ny);
        const nci = nc ? nc.row * cols + nc.col : -1;
        // stepping onto a cell that is not floor (flames, an obstacle, off the plan) is refused unless that is where one already is
        if (nci < 0 || (!epoch.walk[nci] && epoch.walk[ci] && !grid.wallBlocked[nci])) moved = false;
        else if (!epoch.walk[nci] && !grid.walk[nci] && !grid.wallBlocked[nci] && grid.walk[ci]) moved = false;
        else { x[i] = nx; y[i] = ny; cell[i] = nci; }
      }
      // Stand-offs. Two people can hold each other in place for good where the movement model gives neither a way past:
      // pushed against the end of a row of seats by the person behind, or meeting head-on in the gap between two rows
      // (found 7 December 2026: up to 13 % of trials in the cinema template ended with people still inside). Real
      // people squeeze past. So when a person and everybody near them (at most two people) have got nowhere
      // (`heldMoveM`) for `heldAfterS`, the person takes a slow step towards the neighbouring floor cell nearest their
      // exit, and the other person does not stop it. Walls and furniture are respected as always; never next to a door,
      // so a door's capacity is kept; and a queue or a crowd, where the people ahead are moving, is not affected.
      if (!(hyp(px - heldX[i]!, py - heldY[i]!) < CSM.heldMoveM)) { heldX[i] = px; heldY[i] = py; heldSince[i] = t; }
      // a stand-off: held, and so is everybody near (in a queue the people ahead are getting somewhere)
      let standoff = !nearDoor && nAll <= 2 && t - heldSince[i]! > CSM.heldAfterS;
      for (let k = 0; standoff && k < cnt; k++) if (nbD[k]! <= rad && !(t - heldSince[nbJ[k]!]! > CSM.heldAfterS)) standoff = false;
      if (standoff) {
        const vSqueeze = vFree * CSM.squeezeFactor;
        // the direction: towards the neighbouring floor cell nearest the exit (not the smoothed route direction, which
        // can cut the corner of a closed area); the next best if a wall is in the way
        {
          const r0 = (ci / cols) | 0;
          const c0 = ci - r0 * cols;
          let tried = 0;
          let lastBest = -Infinity;
          while (tried++ < 8) {
            let best = -1;
            let bestT = T[ci]!;
            for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const rr = r0 + dr, cc = c0 + dc;
              if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
              const n = rr * cols + cc;
              const tn = T[n]!;
              if (!epoch.walk[n] || !(tn < bestT) || tn <= lastBest) continue;
              best = n; bestT = tn;
            }
            if (best < 0) break;
            lastBest = bestT;
            const br = (best / cols) | 0;
            const gx = grid.originX + (best - br * cols + 0.5) * m - px;
            const gy = grid.originY + (br + 0.5) * m - py;
            const gl = hyp(gx, gy) || 1;
            const va = vSqueeze;
            const qx = px + (gx / gl) * va * dti;
            const qy = py + (gy / gl) * va * dti;
            if (moveBlocked(solid, px, py, qx, qy)) continue;
            const qc = cellOfPoint(grid, qx, qy);
            const qci = qc ? qc.row * cols + qc.col : -1;
            if (qci >= 0 && (epoch.walk[qci] || !epoch.walk[ci])) { nx = qx; ny = qy; x[i] = qx; y[i] = qy; cell[i] = qci; moved = true; break; }
          }
        }
      }
      const stepLen = moved ? hyp(nx - px, ny - py) : 0;
      // time lost in this step: the shortfall against what this person would have walked here with nobody about
      const vAlone = squeeze && grid.tight[ci] ? vFree * CSM.squeezeFactor : vFree;
      // (what counts is headway along the route: being jostled sideways or backwards in a queue is not progress)
      const made = moved ? Math.max(0, (nx - px) * d0x + (ny - py) * d0y) / dti : 0;
      if (vAlone > 1e-9 && made < vAlone) {
        const lost = dti * (1 - made / vAlone);
        lostT[i] = lostT[i]! + lost;
        delayCell[ci] = delayCell[ci]! + lost;
        const togo = T[ci]!;
        if (togo < Infinity) delayTau[ci] = delayTau[ci]! + lost * togo;
      }
      velX[i] = moved ? (nx - px) / dti : 0;
      velY[i] = moved ? (ny - py) / dti : 0;
      if (stepLen < 0.02 * dti) stall[i] = stall[i]! + dti;
      // getting somewhere again: judged against what this person can do, since a slow walker sidling at `squeezeFactor` never
      // reaches a fixed speed and would otherwise sidle across open floor for the rest of the run
      else if (stepLen > Math.min(0.3, 0.5 * CSM.squeezeFactor * vFree) * dti) stall[i] = 0;
      const isSlow = stepLen < CSM.queueSpeedFraction * free[i]! * dti && T[ci]! <= ROUTE.viewTimeS;
      slow[i] = isSlow ? 1 : 0;
      // crawling and not at a door (where every step counts for the capacity): next decision in 0.3 s
      nextStep[i] = step + (!nearDoor && nAll >= 6 && stepLen < CSM.crawlSpeedMS * dti ? crawlSteps : 1);
      if (moved && moveBlocked(solid, px, py, x[i]!, y[i]!)) wallViolations++; // independent of the slide logic above: must stay 0
    }

    // ---- deadlock watchdog ----
    if (step % windowSteps === 0) {
      let maxDisp = 0;
      for (let i = 0; i < N; i++) {
        if (status[i] !== MOVING) continue;
        const d = hyp(x[i]! - refX[i]!, y[i]! - refY[i]!);
        if (d > maxDisp) maxDisp = d;
        refX[i] = x[i]!;
        refY[i] = y[i]!;
      }
      if (exitsThisWindow === 0 && pendingCount === 0 && maxDisp < 0.5) quietWindows++;
      else quietWindows = 0;
      exitsThisWindow = 0;
      if (quietWindows >= 3) { gaveUp = true; break; } // nobody can make progress any more: the rest are counted as trapped
    }

    // ---- ENG-06: every few seconds, routes take the crowd into account ----
    if (congestion && step % congestionEvery === 0) refreshCongestion();

    // ---- once a second: measure the crowd (density, level of service, crowd pressure, counter-flow) ----
    if (sampler && step % sampleEvery === 0) {
      for (let i = 0; i < N; i++) {
        const s = status[i]!;
        present[i] = s === PENDING || s === MOVING || s === STUCK ? 1 : 0;
      }
      sampler.sample(present, x, y, velX, velY, sampleEvery * dt, density);
      // RES-05: how much each place is used, and how fast the people moving through it walk
      for (let i = 0; i < N; i++) {
        if (status[i] !== MOVING) continue;
        const c = cell[i]!;
        usageS[c] = usageS[c]! + sampleEvery * dt;
        speedSum[c] = speedSum[c]! + hyp(velX[i]!, velY[i]!);
        speedN[c] = speedN[c]! + 1;
      }
    }

    if (trace && step % traceEvery === 0) snapshot(t);
  }
  snapshot(step * dt);

  // People who could not get out stay where they are while the smoke keeps thickening; follow their exposure to the end (1 s steps).
  if (hazards.fires.length > 0) {
    const trapped: number[] = [];
    for (let i = 0; i < N; i++) if (status[i] === STUCK || status[i] === MOVING || status[i] === PENDING) trapped.push(i);
    for (let tt = step * dt; trapped.length > 0 && tt < ctx.timeLimitS; tt += 1) {
      for (let k = trapped.length - 1; k >= 0; k--) {
        const i = trapped[k]!;
        dose[i] = dose[i]! + fireDoseRate(hazards.fires, cell[i]!, tt) + zoneDoseRate(hazards, cell[i]!, tt);
        if (dose[i]! >= 1 || inHazard(hazards, x[i]!, y[i]!, cell[i]!, tt)) {
          status[i] = DEAD;
          casualties++;
          casualtyCells.push({ x: x[i]!, y: y[i]! });
          trapped.splice(k, 1);
        }
      }
    }
  }

  const evacuated = evacuationTimes.length;
  const exitLoads = new Map<string, number>();
  let loadSum = 0;
  ctx.exitIds.forEach((id, e) => { exitLoads.set(id, exitLoad[e]!); loadSum += exitLoad[e]!; });
  // Independent bookkeeping (counted from the final status of every agent), so conservation is a real check.
  let outCount = 0;
  let deadCount = 0;
  let stillIn = 0;
  let notFinished = 0;
  const timedOut = !gaveUp && step >= maxSteps;
  for (let i = 0; i < N; i++) {
    if (status[i] === OUT) outCount++;
    else if (status[i] === DEAD) deadCount++;
    else {
      stillIn++;
      // still waiting or walking when the clock ran out is "not finished"; everything else had no way out
      if (timedOut && (status[i] === MOVING || status[i] === PENDING)) notFinished++;
    }
  }
  let crushPeople = 0;
  for (let i = 0; i < N; i++) if (density.personCrushS[i]! >= CROWD.crushMinS) crushPeople++;
  const conservationOk = outCount === evacuated && deadCount === casualties && loadSum === evacuated && outCount + deadCount + stillIn === N;
  const sortedT = Float64Array.from(evacuationTimes).sort();
  const t95People = sortedT.length > 0 ? sortedT[Math.min(sortedT.length - 1, Math.floor(0.95 * (sortedT.length - 1) + 0.5))]! : NaN;
  return {
    evacuationTimes,
    casualties,
    remaining: stillIn,
    trapped: stillIn - notFinished,
    notFinished,
    conservationOk,
    exitLoads,
    densityAccum: density.peak,
    peakDensity: density.peakDensity,
    peakDensityCell: { row: (density.peakCell / cols) | 0, col: density.peakCell % cols },
    lastCompletion,
    critSeconds: density.crushS,
    density,
    crushPeople,
    params,
    kindPeople,
    kindOut,
    kindTimeSum,
    kindLast,
    kindSplit,
    clusterLast,
    exitUsed,
    rooms: { people: roomPeople, out: roomOut, timeSum: roomTimeSum, first: roomFirst, last: roomLast },
    curves: { out: outHist, door: doorHist },
    chairBlocked,
    usage: { usageS, speedSum, speedN },
    assembly: { last: asmLast, counts: asmCount },
    timeline: { react: tlReact, free: tlFree, delayed: tlDelayed },
    clusterSplit,
    delayCell,
    delayTau,
    casualtyCells,
    clusterTimeSum,
    clusterTimeCount,
    clusterExitCounts,
    queueWaitSum,
    queueCount,
    queueMax,
    wallViolations,
    exitFirstT,
    exitLastT,
    t95People,
    trace,
  };
}
