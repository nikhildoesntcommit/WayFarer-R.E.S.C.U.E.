/** The shapes shared by the parts of the building engine: the prepared plan, the sampled people, one run's outcome. */
import type { Cell, GroupMix, Plan } from '../types';
import type { DensityRecord } from './density';
import type { Grid } from './grid';
import type { HazardRuntime } from './hazards';

export interface ClusterInfo {
  id: string;
  label: string;
  people: number;
  mix: GroupMix;
  /** Flat indices of the walkable cells inside the cluster polygon (or within a hotspot's radius). */
  cells: number[];
  /** Hotspots only: cumulative sampling weights over `cells` (bunched around the centre). Absent = uniform. */
  cum?: number[];
  /** Exit indices that at least one of the cluster's cells can reach (before any hazard fires). */
  reachableExitIdx: number[];
  preferredExitIdx: number;
  /** ENG-07: a wheelchair user starting here can reach an exit without passing a door narrower than a wheelchair */
  chairReachable: boolean;
}

/** Everything that is identical across Monte Carlo runs of one plan (grid, routing fields, capacities). */
export interface SimContext {
  plan: Plan;
  grid: Grid;
  exitIds: string[];
  exitIndex: Map<string, number>;
  /** persons/s per exit */
  capacity: Float64Array;
  /** per exit: 1 where the flat cell is one of that exit's opening cells */
  exitCellFlag: Uint8Array[];
  /** per exit: index into grid.doorLines */
  exitDoor: Int32Array;
  /** persons/s per door (every door, indexed like grid.doorLines): the SFPE capacity no door may exceed */
  doorCapacity: Float64Array;
  hazards: HazardRuntime;
  clusters: ClusterInfo[];
  unreachableClusters: string[];
  /** ENG-07: per door (indexed like grid.doorLines), 1 where a wheelchair cannot pass; null when every door is wide enough or nobody uses a wheelchair */
  narrowForChair: Uint8Array | null;
  /** the exits people normally come in by, 1 per exit; null when that is all of them (engine/knowledge.ts) */
  everyday: Uint8Array | null;
  /** ENG-10: assembly areas (centre, capacity); empty when none is drawn */
  assembly: { id: string; label: string; x: number; y: number; capacity: number; capacityAssumed: boolean }[];
  totalPeople: number;
  /** Simulated seconds after which a run stops (the plan's own value, or chosen from the building and the crowd). */
  timeLimitS: number;
}

export interface AgentSampling {
  clusterId: string;
  clusterIdx: number;
  startCell: Cell;
  x: number;
  y: number;
  freeSpeed: number; // m/s
  preMovementDelay: number; // s (already includes the plan's alarm time)
  /** the person's own share of that delay, s: what is left of it once they have seen the fire themselves */
  ownDelay?: number;
  exitChoice: string; // door ID, '' when no exit is reachable
  exitIdx: number;
  /** Fixed per-exit misjudgement of travel time (lognormal, median 1). Length = number of exits. */
  perceive: number[];
  /** Keeps reconsidering the exit while walking (false for people following a manual cluster -> exit assignment). */
  replans: boolean;
  /** thinks only of the doors people normally come in by, as long as one of them is left (engine/knowledge.ts) */
  habit?: boolean;
  /** body radius, m */
  radius: number;
  /** 0 adult, 1 child, 2 older adult, 3 wheelchair user (the order of KINDS in sampling.ts) */
  kind?: number;
  /** how far the body's centre stays from a wall face, m (absent = the general clearance, CSM.wallBodyRadiusM) */
  wallClear?: number;
}

/** The per-trial draw of the inputs nobody knows exactly (constants.UNCERTAINTY). All are multipliers with median 1. */
export interface TrialParams {
  preMovement: number;
  speed: number;
  doorFlow: number;
  timeGap: number;
}
export type AgentSample = AgentSampling[] & { params?: TrialParams };

export interface TraceFrame {
  t: number;
  pos: Float32Array; // x0,y0,x1,y1,...
  status: Uint8Array; // 0 waiting, 1 walking, 2 queueing, 3 out, 4 casualty, 5 stuck
  /** with the opening frame only: what kind of person each one is (the order of KINDS in sampling.ts) */
  kinds?: Uint8Array;
}

export interface RunResult {
  evacuationTimes: number[]; // per evacuated person
  conservationOk: boolean;
  casualties: number;
  remaining: number;
  /** Of `remaining`: people with no usable way out (cut off, boxed in, or the crowd could make no further progress). */
  trapped: number;
  /** Of `remaining`: people still on their way when the run reached its time limit. */
  notFinished: number;
  exitLoads: Map<string, number>;
  densityAccum: Float32Array; // per-cell PEAK Voronoi density over the run (persons/m²)
  peakDensity: number;
  peakDensityCell: Cell;
  /** Everything the once-a-second crowd measurement recorded (ENG-08, ENG-09). */
  density: DensityRecord;
  /**
   * ANL-01: where each person's time went, indexed like the sampled people. For everyone who got out,
   * react + free + delayed equals their evacuation time; NaN for those who did not.
   *  react   = from t = 0 until they started to move (the alarm delay and their own reaction time);
   *  free    = the time the walk would have taken with nobody in the way;
   *  delayed = time lost to other people and to waiting at doors.
   */
  timeline: { react: Float32Array; free: Float32Array; delayed: Float32Array };
  /** The same three parts summed over the people of each area who got out: [area * 3 + (0 react, 1 free, 2 delayed)]. */
  clusterSplit: Float64Array;
  /** People who spent at least CROWD.crushMinS seconds above the crush density. */
  crushPeople: number;
  /** The uncertain inputs this trial used (multipliers, median 1). */
  params: TrialParams;
  /** By kind of person (adult, child, older adult, wheelchair user): how many there were, how many got out, their summed and their latest time. */
  kindPeople: Float64Array;
  kindOut: Float64Array;
  kindTimeSum: Float64Array;
  kindLast: Float64Array;
  /** Summed react, free and delayed time of those of each kind who got out: [kind * 3 + part]. */
  kindSplit: Float64Array;
  /** When the last person of each people area got out (NaN if nobody did). */
  clusterLast: Float64Array;
  /** RES-04: per person, the index (into the context's exitIds) of the exit they left by; -1 if they did not get out */
  exitUsed: Int16Array;
  /** RES-06: per space (room) a person starts in: people, people out, sum of their times, first and last out (NaN if none) */
  rooms: { people: Float64Array; out: Float64Array; timeSum: Float64Array; first: Float64Array; last: Float64Array };
  /**
   * RES-01, RES-03: arrivals outside per time bin (bin width timeLimitS / CURVES.bins), for the series
   * [everyone, each exit, each kind, each people area], and passages through each door (either way) per bin.
   */
  curves: { out: Uint32Array; door: Uint32Array };
  /** ENG-07: wheelchair users with no way out that a wheelchair can pass (others could have left from where they stood) */
  chairBlocked: number;
  /** ENG-10: when the last person reached an assembly area (NaN with none), and how many reached each */
  assembly: { last: number; counts: Float64Array };
  /** RES-05: seconds people spent moving on each cell, and the summed speeds and number of samples behind a mean speed */
  usage: { usageS: Float32Array; speedSum: Float32Array; speedN: Float32Array };
  /** Person-seconds lost at each grid cell, and the same weighted by the walking time still to go from there. */
  delayCell: Float32Array;
  delayTau: Float32Array;
  // ---- extras used by the analysis layer ----
  lastCompletion: number;
  critSeconds: Float32Array; // per cell: seconds the density exceeded CROWD.crushDensity (the same array as density.crushS)
  casualtyCells: { x: number; y: number }[];
  clusterTimeSum: Float64Array;
  clusterTimeCount: Float64Array;
  clusterExitCounts: number[][]; // [cluster][exit]
  queueWaitSum: Float64Array; // per exit
  queueCount: Float64Array;
  queueMax: Float64Array;
  wallViolations: number;
  /** per exit: when its first and last person left (s), for the busy-time flow rate */
  exitFirstT: Float64Array;
  exitLastT: Float64Array;
  /** time by which 95% of the people who got out had left */
  t95People: number;
  trace?: TraceFrame[];
}

export interface SimOptions {
  /** V1 behaviour: everyone walks to the exit that was quickest at the start and never reconsiders (for comparisons and tests). */
  staticRouting?: boolean;
  /** ENG-06 off: routes ignore the crowd (for comparison and for cases that test the movement model alone). */
  noCongestionRouting?: boolean;
  trace?: boolean;
  /** Test hook: no pre-movement delay, everyone starts at t = alarm time. */
  noPreMovement?: boolean;
  /** Test hook: treat every person as an individual (no companion groups). */
  noGroups?: boolean;
  /** Validation hook: every trial uses the central parameter values (no per-trial parameter uncertainty). */
  noParamUncertainty?: boolean;
  /** Validation hook: doors are not held to the SFPE capacity, so the flow that emerges from the movement model can be measured. */
  noDoorCap?: boolean;
  /** Validation hook: time step (s) instead of SIM.dtS, for the step-size sensitivity check. */
  dtS?: number;
  /**
   * The trial's uncertain inputs, when they are chosen outside the sampler (the Latin hypercube of UQ-02). The sampler
   * still makes its own four draws first and discards them, so everything else about the trial is unchanged.
   */
  trialParams?: TrialParams;
  /** Measurement hook: draw the uncertain inputs independently in every trial, as version 4 did, instead of from the Latin hypercube. */
  independentParams?: boolean;
  /** Skip the once-a-second crowd measurement (for bulk runs that only need times, such as building a training set). */
  noDensity?: boolean;
}
