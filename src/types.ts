export interface WorldPoint { x: number; y: number; }
export type WorldPolygon = WorldPoint[];

export interface Cell {
  row: number;
  col: number;
}

export type DoorType = 'opening' | 'hinged' | 'double' | 'sliding' | 'revolving' | 'turnstile' | 'roller-shutter' | 'gate';
export type CapacityBasis = 'sfpe' | 'emergent' | 'measured' | 'code';

export interface Door {
  id: string;
  wallId: string;
  startWorld: WorldPoint;
  endWorld: WorldPoint;
  widthM: number;
  isExit: boolean;
  // ---- ENG-12: doors as real objects. All optional: absent = a plain opening at the SFPE capacity, never locked. ----
  doorType?: DoorType;
  leaves?: 1 | 2;
  /** which side of the wall the leaf swings into, as seen walking from the wall's start to its end */
  swing?: 'left' | 'right' | 'none';
  /** locked (or otherwise shut) from this many seconds after the start: no one passes after it */
  lockedFromS?: number;
  selfClosing?: boolean;
  /** people normally come in by this door, so it is the exit they think of first (engine/knowledge.ts) */
  entrance?: boolean;
  /** where the door's capacity comes from; absent = the type's default (doors.ts) */
  capacityBasis?: CapacityBasis;
  /** measured or code basis: persons per second through the whole door */
  capacityPps?: number;
  /** measured or code basis: where the value comes from (a drill, a clause) */
  capacitySource?: string;
}

export interface GroupMix {
  adult: number;
  child: number;
  elderly: number;
  wheelchair: number;
}

/**
 * A "people area": floor space where a number of people are spread evenly at the moment the alarm sounds.
 * (The type keeps its historical name; the interface calls it an area. It has nothing to do with walls.)
 */
export interface Cluster {
  id: string;
  label: string;
  polygonWorld: WorldPolygon;
  people: number;
  groupMix: GroupMix;
  /** Set only on the synthetic cluster built from a hotspot (see utils/sources.ts); never stored in a plan. */
  hotspot?: { at: WorldPoint; radiusM: number };
}

/**
 * A point where extra people are gathered (a food stall, a notice board, a stage). Their number is ADDED to any
 * area they stand in; they bunch around `at`, thinning out to nothing at `radiusM`.
 */
export interface Hotspot {
  id: string;
  label: string;
  at: WorldPoint;
  people: number;
  radiusM: number;
  groupMix: GroupMix;
}

export interface Hazard {
  id: string;
  kind: 'blocked_exit' | 'no_go_zone' | 'fire_origin';
  polygonWorld?: WorldPolygon;
  doorId?: string;
  activeAtSeconds: number;
  /**
   * no_go_zone only (V5). What the zone does from `activeAtSeconds`:
   *  - 'closed': nobody may enter; people already inside walk out;
   *  - 'slow'  : passable at `speedFactor` of normal speed (debris, water on the floor);
   *  - 'lethal': closed to entry, and anyone inside for `lethalAfterS` seconds is a casualty (0 = at once).
   * Absent = the V3 behaviour ('lethal' at once), so that old plans give the results they always gave.
   */
  effect?: 'closed' | 'slow' | 'lethal';
  speedFactor?: number;
  lethalAfterS?: number;
}

/** Floor where people walk more slowly: stairs, a ramp, rows of fixed seats. */
export interface SpeedZone {
  id: string;
  kind: 'stairs' | 'ramp' | 'seating' | 'rough';
  label: string;
  polygonWorld: WorldPolygon;
  /** walking speed here relative to open level floor (0.2 .. 1) */
  speedFactor: number;
}

/** A picture (a photographed or scanned floor plan) shown under the drawing so it can be traced. Stored with the plan, offline. */
export interface Underlay {
  dataUrl: string;
  /** world position of the image's lower-left corner and its size in metres */
  x: number;
  y: number;
  widthM: number;
  heightM: number;
  opacity: number;
  /** EDIT-18: turned about its centre, degrees anticlockwise */
  rotationDeg?: number;
  /** EDIT-18: the part of the picture shown, as fractions of its width and height cut from each side */
  crop?: { left: number; right: number; top: number; bottom: number };
}

/** A drawn wall centre-line. wallsWorld polygons are derived from these. */
/** EDIT-17: notes on the drawing: a text label, a dimension line, an arrow, or the title block. Never read by the simulation. */
export interface Annotation {
  id: string;
  kind: 'text' | 'dimension' | 'arrow' | 'title';
  a: WorldPoint;
  /** the other end of a dimension line or an arrow */
  b?: WorldPoint;
  text?: string;
}

/**
 * EDIT-15: what is known about a room besides its walls. The room itself is found from the walls; this record is pinned
 * to it by a point inside it, so it follows the room through any change that keeps that point inside.
 */
export interface RoomInfo {
  id: string;
  label: string;
  /** what the room is used for: one of the occupancy uses (OCCUPANCY_PRESETS) or 'other' */
  use?: string;
  /** floor to ceiling, m */
  heightM?: number;
  at: WorldPoint;
}

/** EDIT-14: a window in a wall. People cannot pass it; it matters for smoke and for rescue (later tasks). */
export interface WindowOpening {
  id: string;
  wallId: string;
  startWorld: WorldPoint;
  endWorld: WorldPoint;
  widthM: number;
  /** height of the sill above the floor, m (absent: not recorded) */
  sillM?: number;
}

/** EDIT-11: what a wall is made of. Every kind stops people; the kind matters for how it is drawn, and later for smoke and sight. */
export type WallKind = 'solid' | 'barrier' | 'glazed' | 'partition' | 'fence';

export interface WallSegment {
  id: string;
  a: WorldPoint;
  b: WorldPoint;
  /** EDIT-11: thickness in metres (absent = the default, SIM.wallThicknessM) */
  thicknessM?: number;
  /** absent = solid */
  kind?: WallKind;
  /** set on the pieces of a curved wall, all with the same id: the arc they approximate */
  curve?: { id: string; cx: number; cy: number; radiusM: number };
}

export interface AssemblyArea {
  id: string;
  label: string;
  polygonWorld: WorldPolygon;
  /** how many people it holds; absent = area × ASSEMBLY.standingDensity (ASSUMED) */
  capacity?: number;
}

/** SCAN-09. How a level was captured, kept with the plan and printed in the report. Every field after `capturedAt` is optional: older files have none of them. */
export interface ScanInfo {
  /** The scan method as the scan menu names it */
  method: string;
  capturedAt: number;
  /** Share of the outline's length backed by wall measurements, 0..1 (the scan's coverage) */
  wallSupport?: number;
  /** Scatter of the wall measurements about the fitted walls (RMS), metres */
  rmsM?: number;
  note?: string;
  /** The device as its browser describes it, e.g. "Android phone, Chrome 131" */
  device?: string;
  /** What measured the room */
  sensor?: 'depth' | 'rays' | 'orientation' | 'motion' | 'simulated' | 'typed';
  /** Walls in the outline */
  walls?: number;
  /** Walls (numbered from 1, in outline order) drawn where no measurement supported them */
  inferredWalls?: number[];
  /** Measurements collected */
  samples?: number;
  /** Corners squared to right angles at review */
  squared?: boolean;
  /** One tape measurement that rescaled the plan */
  calibration?: { measuredM: number; trueM: number; scale: number };
  /** SCAN-02: the version of the room reconstruction that drew the walls from the evidence */
  reconstruction?: number;
  /**
   * Where the walls stand against what was measured: 'inner', the measured outline is the inside face of the walls
   * (from version 5.0.0). Absent: the walls are centred on it, as earlier versions drew them.
   */
  measuredFace?: 'inner';
}

export interface Plan {
  /**
   * 3 = the validated model of format version 3 (src/model/format.ts). Plans are held in memory in this shape; files and
   * stored plans of versions 1 and 2 are converted on load (src/model/load.ts), and every load path validates.
   */
  version: 3;
  id: string;
  name: string;
  source: 'camera' | 'draw';
  metresPerCell: number;
  buildingPerimeterWorld: WorldPolygon;
  wallsWorld: WorldPolygon[];
  obstaclesWorld: WorldPolygon[];
  doors: Door[];
  /** People areas (historical name). */
  clusters: Cluster[];
  hotspots: Hotspot[];
  hazards: Hazard[];
  alarmTimeSeconds: number;
  masterSeed: number;
  createdAt: number;
  updatedAt: number;
  // ---- Additions required by the spec's own features (flagged in the hand-over notes) ----
  /** Wall centre-lines: needed so doors/exits can be placed on, and plans re-edited from, a wall. */
  wallSegments?: WallSegment[];
  /** Per-cluster exit override. Required for the "reassign cluster to Exit B" what-if. */
  clusterExitAssignment?: Record<string, string>;
  // ---- V4 ----
  /** Stairs, ramps and other slow floor. */
  zones?: SpeedZone[];
  /** How quickly people react to the alarm (constants.RESPONSE_PRESETS). Absent = 'typical'. */
  response?: 'immediate' | 'drilled' | 'typical' | 'slow' | 'asleep';
  /** Which exits people know. Absent = worked out from `response` (engine/knowledge.ts). */
  exitKnowledge?: 'all' | 'regular' | 'visitors';
  /** Labels for obstacles, parallel to obstaclesWorld (furniture, pillars, a stage). */
  obstacleLabels?: string[];
  underlay?: Underlay;
  /** EDIT-18: further pictures on the same level */
  moreUnderlays?: Underlay[];
  /** How a scanned plan was captured and how well the walls were supported by the data (SCAN-09). */
  scanInfo?: ScanInfo;
  /** SCAN-02: the room scan's evidence grids (see `scan/room/evidenceFile.ts`), so the walls can be drawn again from what was measured. Stored once outside the plan's JSON (MODEL-04). */
  scanEvidence?: string;
  /** How the plan came to be, as the file format names it. `source` (draw / camera) only says whether the outline is traced from the walls. */
  origin?: 'drawn' | 'scan' | 'typed' | 'imported';
  /** Stable ids of the obstacles, parallel to obstaclesWorld. */
  obstacleIds?: string[];
  /** How high each obstacle stands, m, parallel to obstaclesWorld; null or absent: not known. For the 3-D view only. */
  obstacleHeights?: (number | null)[];
  /** Where this level sits in its project file (kept so that a file is written back as it was read). */
  container?: { buildingId: string; buildingName: string; levelId: string; levelName: string; elevationM: number; heightM?: number };
  /** Data a later version of the format stored in the file; kept and written back, never interpreted. */
  extras?: { project?: unknown; level?: unknown };
  /** RES-09: a clearance time to judge the result against (a code or guide value, or the owner's own), with where it comes from */
  targetTimeS?: number;
  targetSource?: string;
  /** ENG-10: assembly areas outside the building, where people go once they are out. */
  assemblyAreas?: AssemblyArea[];
  /** Simulated time (s) after which a run is stopped. Absent = chosen from the size of the building and the crowd (engine/context). */
  maxTimeS?: number;
  /** EDIT-14: windows (not passable) */
  windows?: WindowOpening[];
  /** EDIT-15: names, uses and heights of rooms */
  rooms?: RoomInfo[];
  /** EDIT-17: notes on the drawing, and where north is (degrees anticlockwise from the top of the plan; absent: no north arrow) */
  annotations?: Annotation[];
  northDeg?: number;
}

export interface MapScenario {
  id: string;
  disasterKind: 'earthquake' | 'flood' | 'cyclone';
  originLat: number;
  originLon: number;
  magnitude?: number; // earthquake
  waterLevelM?: number; // flood (V1 scenarios; V2 uses rainfallMm)
  riseRateMperHr?: number; // flood (V1)
  rainfallMm?: number; // flood: rainfall in 24 h that triggers it
  category?: 1 | 2 | 3 | 4 | 5; // cyclone
  headingDeg?: number; // cyclone: direction of travel, degrees clockwise from north (omitted = from the sea, across the coast)
  speedKmh?: number; // cyclone: translation speed
  leadHours?: number; // cyclone: warning time before landfall
  strikeDeg?: number; // earthquake: fault direction
  masterSeed: number;
  createdAt: number;
}

export interface SimulationResult {
  strategy: 'as_marked';
  runs: number;
  completionTimes: Float32Array;
  exitTimes: Float32Array;
  p50: number;
  p95: number;
  mean: number;
  stdDev: number;
  ci95P50Lower: number;
  ci95P50Upper: number;
  ci95P95Lower: number;
  ci95P95Upper: number;
  /** Sums over all runs; divide by `runs` for the per-run mean. evacuated+casualties+remaining === runs*totalPeople. */
  evacuated: number;
  casualties: number;
  remaining: number;
  unreachable: string[];
  /** Mean persons per run through each exit. */
  exitLoads: Record<string, number>;
  /** exitLoads / totalPeople (share of the crowd that used the exit). */
  exitUtilisation: Record<string, number>;
  /** Mean queue wait (s) at each exit, over everyone who queued. */
  exitQueueTimes: Record<string, number>;
  /** Mean over runs of each cell's peak local density (persons/m²), row-major. */
  densityHeatmap: Float32Array;
  heatmapRows: number;
  heatmapCols: number;
  conservationPass: boolean;

  // ---- Optional extras the rules need (the spec's rule table references values the base type lacks) ----
  totalPeople?: number;
  exitQueueMaxTimes?: Record<string, number>;
  peakDensity?: number;
  peakDensityCell?: Cell;
  /** where the crowd is packed past the crush limit for longest, and for how long in an average run */
  bottleneckSeconds?: number;
  bottleneckCell?: Cell;
  casualtyHotspot?: { x: number; y: number; meanPerRun: number };
  clusterMeanTimes?: Record<string, number>;
  clusterExitShare?: Record<string, Record<string, number>>;
  clusterPeople?: Record<string, number>;
  /** 5th and 95th percentile of the time the last person leaves, across trials (the spread a planner should expect). */
  p05?: number;
  /** Median over trials of the time by which 95% of the people who got out had left. */
  t95People?: number;
  /** Mean flow (persons/s) through each exit while it was busy, and the handbook (SFPE) capacity it is limited to. */
  exitFlowRates?: Record<string, number>;
  exitCapacities?: Record<string, number>;
  /** Engine that produced the result. */
  engine?: string;
  /**
   * The two reasons somebody is still inside (sums over runs; trapped + notFinished === remaining):
   * trapped = no usable way out; notFinished = still on the way when the run reached its time limit.
   */
  trapped?: number;
  notFinished?: number;
  /** The time limit (s) the runs were given. */
  timeLimitS?: number;
  /**
   * Crowd maps (ENG-08, ENG-09, ANL-01), row-major like densityHeatmap, each a mean over trials:
   * density while the floor was in use, seconds at level of service E or worse, seconds above the crush density,
   * peak crowd pressure (1/s²) and seconds above its warning level, seconds of counter-flow,
   * person-seconds lost at each cell, and the mean walking time still to go of the people who lost them there.
   */
  maps?: {
    meanDensity: Float32Array; congestedS: Float32Array; crushS: Float32Array; pressurePeak: Float32Array;
    pressureS: Float32Array; shearS: Float32Array; delayS: Float32Array; delayTau: Float32Array;
    /** RES-05: seconds people spent moving on each cell (mean per trial) and their mean speed there (m/s); absent in older results */
    usageS?: Float32Array; speed?: Float32Array;
  };
  /** Person-seconds per trial spent at each level of service, A to F. */
  losPersonSeconds?: number[];
  /** People per trial who spent at least CROWD.crushMinS seconds above the crush density. */
  crushPeople?: number;
  /** Mean over everyone who got out of where their time went: waiting to react, walking freely, delayed by others (seconds; they sum to the mean evacuation time). */
  timeSplit?: { react: number; free: number; delayed: number };
  clusterTimeSplit?: Record<string, { react: number; free: number; delayed: number }>;
  /**
   * One row per trial, in trial order (UQ): the time the last person left, the uncertain inputs the trial used, what
   * each exit carried, and when each kind of person and each area was clear. `data` is row-major with `columns.length` columns.
   */
  trials?: { columns: string[]; data: Float32Array };
  /** ANL-07: by kind of person (only kinds that are present). Times in seconds; `last` is when the last of that kind got out. */
  /** RES-06: by the room (space index, see engine/spaces.ts) people start in; people and out are per trial, times in s */
  byRoom?: { space: number; people: number; out: number; meanTime: number; firstMean: number; lastP95: number }[];
  byKind?: { kind: string; people: number; out: number; meanTime: number; react: number; free: number; delayed: number; lastP50: number; lastP95: number }[];
  /** 95th percentile over trials of the time each people area was clear. */
  clusterLastP95?: Record<string, number>;
  /** how many people stood in each of the reported queues of the first run, by door or place: kept, because it is counted on the moving picture, which is not stored */
  queued?: Record<string, number>;
  /** UQ-07: what the result was made from (plan and constants fingerprints, seed, trial count, engine, device). */
  manifest?: import('./uq/manifest').ResultManifest;
  /** UQ-01: whether the 95th-percentile figure had settled when the run stopped. */
  convergence?: { converged: boolean; targetRel: number; halfWidthRel: number; trials: number; maxTrials: number };
  /** ENG-10: when everyone who got out had reached an assembly area (median and 95th percentile over trials), and each area's load against its capacity */
  assembly?: { p50: number; p95: number; areas: { id: string; label: string; capacity: number; capacityAssumed: boolean; load: number }[] };
  /** ENG-07: wheelchair users (sum over trials) who could not get out because every way out passes a door narrower than a wheelchair. Part of `trapped`. */
  wheelchairBlocked?: number;
  /** RES-01, RES-03: people out over time (with the band across trials) and flow through every door. */
  curves?: import('./engine/curves').ResultCurves;
  /** Present for regional (map) results. */
  mapStats?: MapSimStats;
}

export interface Finding {
  id: string;
  severity: 'critical' | 'warning' | 'note';
  category:
    | 'exit_overload'
    | 'bottleneck'
    | 'queue'
    | 'unreachable'
    | 'casualty'
    | 'slow_cluster'
    | 'imbalance'
    | 'road_bottleneck'
    | 'shelter_overload';
  message: string;
  evidence: Record<string, unknown>;
  recommendation: string;
  predictedImprovementSeconds?: number;
  /** Machine-readable change the "Try this" button applies. Absent => no automatic what-if exists. */
  action?: FindingAction;
}

export type FindingAction =
  | { kind: 'widen_exit'; doorId: string; newWidthM: number }
  | { kind: 'reassign_cluster'; clusterId: string; toExitId: string }
  | { kind: 'add_exit'; door: Door }
  | { kind: 'reassign_shelter'; fromShelterId: string; toShelterId: string; people: number };

// ---------------------------------------------------------------------------
// Regional (map) shared shapes
// ---------------------------------------------------------------------------

export interface IndiaGrid {
  rows: number;
  cols: number;
  minLat: number;
  minLon: number;
  resDeg: number;
  /** Cell-centre coordinates, row-major (row 0 = southernmost row). */
  lat: Float32Array;
  lon: Float32Array;
  elevationM: Float32Array;
  population: Float32Array;
  /** 1 = inside India's outline */
  landMask: Uint8Array;
  /** 1 = land cell touching the sea */
  coastMask: Uint8Array;
}

export interface MapAnalysis {
  scenario: MapScenario;
  affectedCellIndices: number[];
  surgeCellIndices: number[];
  /** PGA (g) / wind (m/s) / flood depth (m) per grid cell, for contour rendering. */
  fieldByCell: Float32Array | null;
  totalPopulation: number;
  areaKm2: number;
  settlements: { name: string; population: number }[];
  // ---- extras the road-network simulation needs ----
  /** Earthquake: probability that a road crossing the cell is blocked at t = 0. */
  blockProbByCell?: Float32Array | null;
  /** Flood / cyclone: seconds after the alert at which the cell stops being passable (Infinity = never). */
  blockTimeByCell?: Float32Array | null;
  /** Flood depth (m) per cell for rendering. */
  depthByCell?: Float32Array | null;
  /** Human label of the affected region (nearest town to the origin). */
  regionName: string;
  /** Seconds after the alert at which the hazard first reaches each cell (for the animated replay); Infinity = never. */
  arrivalTimeByCell?: Float32Array | null;
  /** Length of the animated replay in scenario seconds. */
  durationS?: number;
  /** Cyclone eye track. */
  track?: { t: number; lat: number; lon: number; vmax: number; rmaxKm: number }[];
  /** Plain-language facts about how the hazard was modelled, shown to the user. */
  facts?: string[];
  /** Plausibility notes (rarity of the event at this place). */
  notes?: string[];
  /** Share of each cell's residents who leave their homes (the rest stay, safely or not). */
  evacShareByCell?: Float32Array | null;
  /** People who leave (the footprint population weighted by the shares). */
  evacPopulation?: number;
  /** People who should leave and do not */
  stayPopulation?: number;
  /** of those, the people whose own place is not safe and who have to travel out of it */
  travelPopulation?: number;
  /** 1 where nobody can stay: people have to reach a road outside these cells. The rest of the footprint is damaged, but a sound building there is shelter. */
  unsafeByCell?: Uint8Array | null;
  /** seconds from the warning to the danger, when there is a warning; undefined for an earthquake */
  warningS?: number;
}

export interface MapSimStats {
  edgeFlowShare: { edgeId: string; share: number; label: string }[];
  shelterLoads: { shelterId: string; name: string; load: number; capacity: number; lat?: number; lon?: number }[];
  unreachablePopulation: number;
  /** everybody who has to leave: those with a road out (`totalPeople`), those without one (`unreachablePopulation`) and those who stay all the same (`stayed`) */
  mustLeave?: number;
  /** people who should leave and do not: they do not believe the warning, never hear it, or guard their home */
  stayed?: number;
  /** people whose every road out is blocked by the earthquake in a trial, mean per run */
  cutOff?: number;
  /** people still inside when the simulation stops at 72 hours, per run */
  unfinished?: number;
  /** of those who leave home, how many only go to a sound building in the same place */
  localPeople?: number;
  /** ...and how many of them get there, mean per run */
  localSafe?: number;
  /** people on safe ground from which every road to a shelter is shut: they stay in what buildings there are */
  noRoadToShelter?: number;
  /** people who get out and find every shelter they can reach full */
  plannedOverflow?: number;
  /** people whose nearest free shelter place is more than `farShelterS` of driving away */
  farFromShelter?: number;
  totalShelterCapacity?: number;
  /** Minutes by which the hazard reaches a road before 90% of the population has escaped, if it does. */
  floodTimingGapMin?: number;
  floodRegion?: string;
}

export type DataStatus<T> =
  | { status: 'ok'; data: T }
  | { status: 'missing'; reason: string };
