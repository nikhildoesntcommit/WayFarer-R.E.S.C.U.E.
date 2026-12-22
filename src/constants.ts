import { version } from '../package.json';
// Every model parameter lives here, with its source. No magic numbers elsewhere in the codebase.

export const WEIDMANN = {
  v0: 1.34, // m/s, Weidmann 1993 free-flow walking speed
  rhoMax: 5.4, // persons/m², Weidmann 1993
  gamma: 1.913, // m²/person, Weidmann 1993
} as const;

export const DOOR = {
  specificFlowDefault: 1.3, // persons/(m·s), SFPE planning value
  boundaryLayerPerSide: 0.15, // m, SFPE Handbook
  minUsableWidthM: 0.4, // m, below this the door is invalid
} as const;

export const WALKING_SPEED = {
  adultMean: 1.34, adultStdDev: 0.26, adultMin: 0.8, adultMax: 1.8,
  childMean: 0.9, childStdDev: 0.2, childMin: 0.4, childMax: 1.4,
  elderlyMean: 0.8, elderlyStdDev: 0.2, elderlyMin: 0.4, elderlyMax: 1.2,
  wheelchairMean: 0.7, wheelchairStdDev: 0.15, wheelchairMin: 0.3, wheelchairMax: 1.1,
} as const;

/**
 * Reaction time, in two parts: the room's and the person's (engine/reaction.ts). People in one room hear the same alarm
 * and see one another get up, so the room starts as one; only the few seconds each person takes differ. The
 * pre-evacuation database of Lovreglio, Kuligowski, Gwynne & Boyce (2019) records school drills by classroom for this
 * reason: "the students belonging to the same classroom evacuate as a single group".
 *
 * A few people in a small room see and hear the same thing and go almost at once; in a large one word has to spread. The
 * delay follows the floor area A and levels off: `roomMostS` x (1 - exp(-A / roomFullM2)). The two numbers are fitted to the
 * means in that database, taking a school classroom as 55 m² and a cinema as 250 m² (ASSUMED, it does not give the areas):
 *   sixteen school drills, by classroom     20 s measured    21 s here (with the personal delay below)
 *   ten cinema and theatre evacuations      31 s             34 s
 *   four department stores, 1000s of m²     25 to 37 s       34 s
 * Rooms under about 40 m² have not been measured: there the curve is all there is.
 */
export const PRE_MOVEMENT = {
  /** median delay of a room on the `typical` setting: roomMostS x (1 - exp(-floor area / roomFullM2)) */
  roomMostS: 30,
  roomFullM2: 65,
  /** each person's own delay after their room starts to move (standing up, getting round a desk): lognormal. ASSUMED */
  personMedian: 2,
  personSigma: 0.5,
  /** whoever is right beside a fire or another danger sets off this much sooner than the rest of the room, falling to nothing `hazardReachM` away. ASSUMED */
  hazardLeadS: 1.5,
  hazardReachM: 8,
  /** nobody moves sooner than this after the danger starts */
  leastS: 0.5,
  /** both distributions are cut at their 99th percentile: an unbounded tail makes the last person later as the crowd grows, for no physical reason */
  tailZ: 2.326,
} as const;

export const MONTE_CARLO = {
  defaultRuns: 200,
  /** Large crowds run fewer trials (each one is costly); never fewer than this. The count depends only on the plan, so results stay reproducible. */
  minRuns: 40,
  /** UQ-01: after the first `minRuns` trials a run stops at the first multiple of `stepRuns` at which the interval on the 95th percentile is within `targetRel` of it. */
  stepRuns: 20,
  targetRel: 0.03,
  /** runs = clamp(agentRunBudget / people, minRuns, defaultRuns) */
  agentRunBudget: 240_000,
  maxWorkers: 8,
  workerBatch: 10, // trials a worker finishes before handing them back (what is lost at most if it dies)
  workerRetries: 2, // replacements started for a worker that dies before the run is given up
  bootstrapIterations: 1000,
  progressEvery: 20, // runs between progress messages
} as const;

export const DENSITY = {
  neighbourhoodRadiusM: 1.0,
} as const;

/**
 * Crowd density and crowd-danger measurement (ENG-08, ENG-09). Nothing here moves anybody; it is how the crowd is
 * described afterwards. Values marked UNCONFIRMED are quoted from memory of the source and must be checked against it
 * before they are cited in the app or a report (the edition is still to be confirmed).
 */
/**
 * ENG-07. Who fits through an opening. A wheelchair cannot pass a door narrower than this clear width and stops in front
 * of it. ASSUMED: 0.8 m is the common minimum in accessibility guidance (for example 32 inches, 0.81 m, in the US ADA
 * standards); UNCONFIRMED against a cited clause until the code packs (CODE-02) supply one.
 */
export const ACCESS = {
  wheelchairClearWidthM: 0.8,
} as const;

/**
 * ENG-10. Assembly after leaving the building. People walk from their exit to the nearest assembly area in a straight
 * line at their own speed; crowding outside is not modelled (stated wherever the time is shown).
 */
export const ASSEMBLY = {
  standingDensity: 2.0, // people per m² an assembly area holds when no capacity is given. ASSUMED (0.5 m² a person, a common planning figure)
} as const;

/** Results over time (RES-01, RES-03): every trial records arrivals and door passages on this many equal time bins. */
export const CURVES = {
  bins: 200,
} as const;

export const CROWD = {
  cutoffM: 1.0, // m: a person's Voronoi cell is cut off at this distance, so somebody alone reads about 0.32 persons/m²
  averageRadiusM: 0.8, // m: density is taken over a person and everybody this near them together, about 2 m² of floor. ASSUMED
  sampleS: 1.0, // s between measurements of the crowd
  exitDepthM: 0.4, // m: floor counted beyond the line of a final exit when measuring density there (about one body)
  /**
   * Upper density (persons/m²) of walkway levels of service A to E; anything above the last is F.
   * Fruin (1971), from his areas per person of 3.25, 2.32, 1.39, 0.93 and 0.46 m². UNCONFIRMED.
   */
  losUpper: [0.31, 0.43, 0.72, 1.08, 2.17],
  crushMinS: 10, // s: somebody counts as having been in a crush once they have spent this long above the crush density
  crushDensity: 4.7, // persons/m²: sustained density above this is reported as a crush risk. The most the UK Guide to Safety at Sports Grounds allows in a standing area (47 people per 10 m²)
  dangerMinDensity: 1.0, // persons/m²: pressure and counter-flow are only evaluated inside a crowd
  pressureRadiusM: 1.0, // m: neighbourhood over which the velocity variance is taken
  pressureWarning: 0.02, // 1/s²: crowd pressure (density times velocity variance) above which Helbing et al. (2007) observed crowd turbulence. UNCONFIRMED
  shearMinSpeed: 0.2, // m/s: slower than this a person has no direction worth comparing
  shearShare: 0.3, // share of moving neighbours walking the opposite way that counts as counter-flow. ASSUMED
} as const;

export const SEEDS = {
  master: 42,
} as const;

// ---- Route choice (V2). Bounded-rational, queue-aware exit choice; none of this is in the original specification. ----
export const ROUTE = {
  /** Share of people who keep checking whether another exit would be quicker. The rest follow their first choice. */
  replannerShare: 0.7,
  /** Each person misjudges each exit's travel time by a fixed lognormal factor (sigma), so near-equal exits are split. */
  perceptionSigma: 0.1,
  thinkIntervalS: 2, // s between a re-planner's reconsiderations
  viewTimeS: 20, // s of walking: an exit's queue is only visible (and counted) from this close, and from the same room
  commitTimeS: 4, // s from the door: nobody changes their mind this close
  switchMargin: 0.15, // the new exit must look at least this much (fraction) quicker...
  switchMinGainS: 4, // ...and at least this many seconds quicker (hysteresis against flip-flopping)
  switchPenaltyS: 3, // s, the cost of turning around
  maxSwitches: 3, // a person changes their mind for a quicker way at most this often; being blocked by a crowd or a shut door does not count
  enRouteWeight: 0.5, // people walking toward an exit count this much (each) as if already waiting in its queue
  // ENG-06: routes refreshed with the crowd as it stands, so people go round a jammed inner door
  congestionAware: true,
  congestionRefreshS: 5, // s between refreshes of the routing fields
  congestionBlockM: 2, // m: density is measured over squares of about this size (over 1 m squares the noise of single people made a steady crowd weave)
  congestionMemory: 0.85, // weight of the previous measurement (smoothing against flip-flopping)
  congestionMinFactor: 0.15, // the slowest a crowd makes a route look, as a share of free walking speed
  congestionScheme: 'multi2' as 'first' | 'multi1' | 'multi2', // solver for the refreshed fields (cheaper than the static ones; ENG-05 measures each)
  congestionMinDensity: 1.25, // people/m²: below this a crowd is moving, not jammed, and routes ignore it (Fruin level E starts at 1.08)
  congestionExitZoneS: 5, // s of walking from a final exit inside which crowding is left to the exit-queue estimate
  congestionRebuildChange: 0.1, // the fields are remade only when some square's speed factor has moved by more than this
} as const;

/**
 * What people know about the exits (engine/knowledge.ts). The shares are worked back from two observed evacuations in which
 * the entrance and the other exit were equally far, so that everybody who knew both would have split evenly:
 *  - people who use the building: 55 % of a lecture theatre left by the entrance and 45 % by the fire exit (Sime & Kimura
 *    1988). A share s that thinks only of the entrance gives s + (1 - s) / 2 = 0.55, so s = 0.10.
 *  - visitors: 71 % of the people in a mock shop went back to the door they had come in by, so s = 0.42.
 */
export const KNOWLEDGE = {
  onlyEverydayShare: { all: 0, regular: 0.1, visitors: 0.42 },
  mainDoorWidth: 0.9, // ASSUMED: with no door marked, exits at least this share of the widest one's width are the everyday doors
  shutSeenS: 2, // s of walking (under 3 m): this close to a blocked exit a person sees that it is shut. ASSUMED
  tellM: 2, // m: how far somebody who has turned back is heard. ASSUMED
  tellAfterS: 1, // s: before they pass it on. ASSUMED
} as const;
export const KNOWLEDGE_LABELS = {
  all: { label: 'They know every exit', detail: 'Shown in a drill, or led by staff' },
  regular: { label: 'They use the building', detail: 'About 1 in 10 thinks only of the main door' },
  visitors: { label: 'Visitors', detail: 'About 4 in 10 go back to the main door' },
} as const;

// ---- Simulation numerics (not in the original table; named here so nothing is magic) ----
export const SIM = {
  dtS: 0.1, // s, time step (spec §6.5). VV-03: 0.1 and 0.05 agree within noise (VALIDATION.md section 4); 0.2 is too coarse, so no setting offers it
  maxTimeS: 1200, // s: the SHORTEST time limit a run is given; the limit itself is chosen per plan (engine `timeLimitFor`), V3 used this for every plan
  maxTimeCapS: 4 * 3600, // s: the longest time limit chosen automatically
  timeLimitFactor: 2, // the automatic limit is this many times a generous hand estimate of the clearance time
  fireAvoidBandM: 4, // m beyond the fire front within which routes are penalised (heat, smoke, panic)
  fireMinSpeedFactor: 0.2, // effective speed factor for routing right at the fire front (1 at the edge of the band)
  fireTickS: 1, // s, how often the routing fields are recomputed while a fire grows
  defaultMetresPerCell: 0.25, // m, navigation grid resolution (V4: was 0.5; walls are no longer rasterised, see engine/geometry.ts)
  maxCellsPerSide: 360, // grid is coarsened if a plan would exceed this (90 m at 0.25 m)
  wallThicknessM: 0.2, // m, drawn wall thickness
  perimeterMarginM: 1.0, // m, margin added around the walls when the perimeter is derived
  casualtyBinM: Math.SQRT2, // m, side of a "2 m²" casualty-clustering region
  traceIntervalS: 0.5, // s, animation frame spacing for the preview run
  maxTraceFrames: 800, // when the preview reaches this many frames every second one is dropped and the spacing doubles, so the whole run is always covered
  fireMaxEpochs: 40, // routing-field recomputations allowed per growing fire
} as const;

/** Floor-to-ceiling height. Used by the smoke model and the 3-D view when a plan records none. */
export const ROOM_HEIGHT = { defaultM: 2.7, minM: 2, maxM: 20 } as const;

/**
 * Fire and smoke: a t-squared design fire under a two-zone smoke model (engine/fire.ts). Sources beside each value.
 * Values marked ASSUMED are judgements or are quoted from memory of their source; see docs/design-decisions.md.
 */
export const FIRE = {
  alphaKWs2: 0.0469, // kW/s², the "fast" design fire of NFPA 72 and the SFPE Handbook
  peakKW: 5000, // ASSUMED: fuel-limited peak heat release of a room fire
  hrrpuaKWm2: 500, // ASSUMED: heat release per unit burning area of furnishings
  radiativeFraction: 0.35, // ASSUMED: share of the heat that leaves the flames as radiation (0.3 to 0.4 for most fuels)
  wallLoss: 0.5, // ASSUMED: share of the plume's heat that the ceiling and walls take up
  heatOfCombustionKJkg: 20_000, // ASSUMED: mixed furnishings
  sootYield: 0.07, // ASSUMED: kg of soot per kg burnt
  coYield: 0.04, // ASSUMED: kg of carbon monoxide per kg burnt
  extinctionM2kg: 8700, // m² per kg of soot, flaming wood and plastics (FDS User Guide, section on visibility)
  airHeatKJkg: 3000, // kJ per kg of air: 13.1 MJ per kg of oxygen (NIST SP 1026), 23% of air by mass
  usableAirShare: 0.29, // flames go out when the oxygen has fallen from 21% to about 15% (ASSUMED limit), so this much of a room's air feeds them
  flowCoefficient: 0.7, // smoke and air through a doorway (NIST SP 1026, section 3.4.3)
  selfClosingShare: 0.1, // ASSUMED: a door that closes by itself lets smoke through like an opening of this share of its width
  doorHeadM: 2.0, // m, top of a doorway: smoke below this runs through it
  lowestLayerM: 0.3, // m, the layer is not followed closer to the floor than this
  headHeightM: 1.8, // m, smoke below this is breathed
  untenableLayerC: 200, // °C, a layer this hot radiates about 2.5 kW/m² on the people below it
  toleranceFlux: 2.5, // kW/m², radiant heat that bare skin tolerates for only about half a minute (Engineers Australia 2014, from SFPE data)
  impassableFlux: 10, // kW/m², ASSUMED: nobody walks through heat above this
  radiantDoseMin: 10, // (kW/m²)^(4/3) min to incapacitate. ASSUMED (SFPE Handbook value for serious injury, from memory)
  firstFlameM: 0.15, // m, ASSUMED: flames smaller than this across do not yet catch the person beside them
  minClearanceM: 0.5, // m, nobody steps closer than this to something burning
  darknessSpeedMS: 0.3, // m/s, the slowest walk in thick smoke (Purser 2003)
  cueDelayS: 5, // ASSUMED: s; a room that can see the fire, its smoke or another danger never takes longer than this to start, before the person's own delay
  stepS: 0.5, // s, resolution of the front-tracking tables
  maxSmokeTimeS: 900, // s, smoke is followed for at most this long
} as const;

/**
 * Movement model (V4): the collision-free speed model of Tordeux, Chraibi & Seyfried (2016), the model behind JuPedSim.
 * Each person walks along the quickest-route field, steers away from neighbours and walls (exponential repulsion on the
 * DIRECTION only) and walks at  v = min(v_free, (s - l) / T)  where s is the distance to the nearest person ahead:
 * nobody ever walks into the person in front. Starting values are the JuPedSim defaults. Two numbers were calibrated here,
 * `timeGapS` and `aheadWidthFactor`, so that the speed the model produces in a steady crowd follows the Weidmann (1993)
 * speed-density curve that fire-safety handbooks use (VALIDATION.md section 3 lists what was measured: within about 16%
 * between 1 and 3.5 persons/m²). With the published single-file value T = 1.06 s and factor 1 the model walked 20-40% slower
 * than that curve in a dense corridor.
 */
export const CSM = {
  timeGapS: 0.9, // s, T: time gap kept to the person ahead (CALIBRATED, see above; the published single-file fit is 1.06 s)
  neighbourStrength: 8.0, // a
  neighbourRangeM: 0.1, // D
  wallStrength: 5.0,
  wallRangeM: 0.05, // JuPedSim uses 0.02 at dt = 0.01 s; widened for the 0.1 s step used here
  wallTouchM: 0.03, // m beyond the wall clearance at which a person counts as standing against a wall and walks along it
  aheadWidthFactor: 0.75, // CALIBRATED: a person counts as 'ahead' when their centre is within this share of the two body radii of one's path
  cutoffM: 2.0, // m, people farther than this neither steer nor slow anyone
  repulsionCutoffM: 0.7, // m beyond contact at which the steering term is ignored (exp(-7) < 0.001)
  directionRelaxS: 0.3, // s, how quickly a person turns to a new heading
  headOnBias: 0.35, // sideways steer (keep left) when two people face each other, so they pass instead of stopping
  wallBodyRadiusM: 0.15, // m, clearance a body keeps from a wall face
  /** Body radius (m) by kind: shoulder half-breadth (adult 0.2 m: Weidmann / Fruin body ellipse), a wheelchair is about 0.65 m wide. */
  radius: { adult: 0.2, child: 0.15, elderly: 0.2, wheelchair: 0.3 },
  stallWiggleAfterS: 1.5, // s without progress before a person sidesteps
  deadlockWindowS: 90, // s: if nobody has left and nobody has moved 0.5 m in this long, the run stops and the rest count as remaining
  queueSpeedFraction: 0.35, // walking slower than this share of one's free speed near an exit counts as queueing
  clearanceFullM: 0.3, // m from a wall at which the route field stops preferring more clearance
  clearanceMinFactor: 0.55, // route-speed factor right at a wall
  crawlSpeedMS: 0.3, // m/s: below this, inside a crowd, a person re-decides every `crawlDecideS`
  crawlDecideS: 0.3, // s, whatever the time step (counted in steps, a long step let a person jump past the corner of a wall)
  squeezeBelowM: 0.22, // m from a wall: closer than this on both sides is a gap a person has to sidle through
  squeezeFactor: 0.3, // speed in such a gap, as a share of free speed (ASSUMED)
  // a person who has not got `heldMoveM` from where they were for `heldAfterS`, with at most two people near, steps
  // straight along the route (a standoff at the end of a row of seats; not a queue, which is dense)
  heldAfterS: 5,
  heldUpS: 8, // ASSUMED, s: somebody who has got no nearer their exit for this long, because of people heading for another, thinks about going with them
  narrowM: 0.6, // m: something solid this close on both sides means that two people cannot walk round each other
  streamM: 1.2, // m: how far ahead somebody who is held up looks to see where the people in the way are heading
  heldMoveM: 0.3,
  exitAimM: 0.75, // m from the target door within which a person walks straight at the opening
} as const;

/**
 * Parameter uncertainty (V4). Each trial draws its own plausible value for the inputs nobody knows exactly, so the spread
 * of the results covers "we do not know how quickly this crowd reacts", not only the luck of who stands where.
 * Every sigma is ASSUMED (a judgement about how well the quantity is known), applied as a multiplier with median 1.
 */
export const UNCERTAINTY = {
  preMovementSigma: 0.3, // lognormal sigma of the per-trial multiplier on every room's reaction time (how alert the building is that day)
  preMovementLo: 0.4, // ...and its limits
  preMovementHi: 2.5,
  walkingSpeedSigma: 0.07, // normal sd of the per-trial multiplier on everyone's free walking speed
  doorFlowSigma: 0.1, // normal sd of the per-trial multiplier on door capacity
  timeGapSigma: 0.1, // normal sd of the per-trial multiplier on the time gap T
  clampLo: 0.7,
  clampHi: 1.4,
} as const;

/**
 * How quickly a room starts to move once the alarm sounds, as a user choice: a factor on the delay its size gives it
 * (PRE_MOVEMENT). The factors keep the proportions of the case studies in Lovreglio et al. (2019): the quickest schools take
 * about half as long as the sixteen school cases together, and libraries (mean 78 s) two and a half times as long as other
 * large rooms. Sleeping people have to wake first, and the size of the room has nothing to do with that: `medianS` is from
 * three hotels at night in the same database (means of 90 to 137 s, with a long tail).
 * Sigma is the spread between rooms of one building; how quick the whole building is varies as well
 * (UNCERTAINTY.preMovementSigma). `immediate` adds no room delay: everybody already knows they have to leave.
 */
export const RESPONSE_PRESETS = {
  immediate: { label: 'At once', detail: 'Everyone already knows to leave', factor: 0, sigma: 0 },
  drilled: { label: 'Practised drill', detail: 'Staff or a teacher lead people out', factor: 0.5, sigma: 0.2 },
  typical: { label: 'Typical', detail: 'An alarm in a school or office', factor: 1, sigma: 0.2 },
  slow: { label: 'Slow', detail: 'Visitors, no staff, an unclear alarm', factor: 2.5, sigma: 0.35 },
  asleep: { label: 'Asleep', detail: 'Night, woken by the alarm', factor: 1, sigma: 0.7, medianS: 80 },
} as const;
export type ResponsePreset = keyof typeof RESPONSE_PRESETS;

/** Stairs and other slow floor (V4). Factors are horizontal walking speed relative to level floor. */
export const SPEED_ZONES = {
  stairs: { label: 'Stairs', factor: 0.5 }, // Weidmann 1993: about 0.6-0.7 m/s horizontal on stairs against 1.34 m/s on the level
  ramp: { label: 'Ramp', factor: 0.85 }, // ASSUMED
  seating: { label: 'Fixed seating / rows', factor: 0.6 }, // ASSUMED: shuffling along rows of seats or desks
  rough: { label: 'Rough or cluttered floor', factor: 0.7 }, // ASSUMED
} as const;
export type SpeedZoneKind = keyof typeof SPEED_ZONES;

/**
 * Input sanity checks (V4): thresholds for "this is allowed, but is it what you meant?". They produce warnings, never errors.
 * The code-related ones are deliberately round reminders, not a statement of what any particular code requires.
 */
export const SANITY = {
  impossibleDensity: 5.4, // persons/m²: Weidmann's jam density, nobody can move
  crushDensity: 4.0, // persons/m²: a floor filled like this before anyone moves is worth a second look (standing room in a lift)
  fireNearExitM: 4, // m, a fire this close to an exit takes the exit out
  singleExitPeople: 50, // most codes want a second way out above roughly this many people
  travelDistanceM: 30, // m, a typical code limit on travel distance (codes range from about 20 to 45 m)
  drainTimeS: 480, // s: if the doors alone need longer than this to pass the crowd, the exits are undersized
  wheelchairDoorM: 0.8, // m, clear width a wheelchair needs (the same value as ACCESS.wheelchairClearWidthM)
  tinyBuildingM2: 4,
  hugeBuildingM2: 100_000,
  wideDoorM: 6,
} as const;

/**
 * Analysis thresholds (ANL-04, ANL-06, ANL-08). A finding is graded by what it costs (people affected, time lost, how
 * often), not by one fixed number. The few thresholds that remain decide only what is worth mentioning, and each is a
 * judgement (ASSUMED) until the selected code pack supplies a value for the building's use (CODE-06).
 */
export const ANALYSIS = {
  bottleneckMinShare: 0.15, // a queue is reported when it holds at least this share of all the time lost in the building...
  bottleneckMinMeanS: 10, // ...and costs the people of the building at least this many seconds each on average
  bottleneckSeriousMeanS: 60, // above this (seconds per person in the building) it is graded serious
  unusedExitShare: 0.05, // an exit carrying less than this share of the crowd while another has a long queue is pointed out
  unusedExitQueueS: 30,
  equityGapS: 30, // a kind of person whose last member is out this much later than everyone else's (and 20 % later) is pointed out
  equityGapRel: 0.2,
  resilienceAttention: 1.5, // losing one opening multiplies the doors-only time by at least this: attention
  singleExitPeople: 50, // a single exit is pointed out above this many people (most codes ask for a second way out near here; the pack value replaces it)
  crushPeopleAttention: 1, // mean people per trial held above the crush density: worth a look, if they are also...
  crushShareAttention: 0.05, // ...this share of the crowd
  // Serious only when a large part of the crowd is held there: every queue at a door is dense for a while, so a dense
  // queue alone is not graded as danger.
  crushPeopleSerious: 10,
  crushShareSerious: 0.5,
  widenFactor: 1.5, // "Try this" widens an opening by this factor
} as const;

/** The what-if runs behind "What would change it" on the results page: fewer trials than the result itself, the same ones each time. */
export const EXPERIMENTS = {
  runs: 40,
  /** above this many people */
  largeCrowd: 250,
  runsLarge: 20,
  fewerShare: 0.25,
} as const;

export const MAP = {
  earthquake: {
    depthKmDefault: 10,
    magnitudeMin: 5.0,
    magnitudeMax: 8.7, // the largest credible in Zone V (MMAX in engine/disaster/earthquake.ts)
    maxOffLandKm: 150, // an epicentre may lie this far outside Indian land; farther away its shaking does no damage here
    damageThresholdPGA: 0.1, // g, above this is "damaging"
    pgaThresholdsG: [0.05, 0.1, 0.2, 0.4, 0.8, 1.6],
    // Median peak ground acceleration, from the published equation for the kind of crust (coefficients as printed in the
    // OpenQuake engine). Old, hard crust carries shaking much farther than the broken crust of a plate boundary.
    // Stable India and Kachchh, Raghukanth & Iyengar (2007), R = distance to the hypocentre, km, on bedrock:
    //   ln(g) = c1 + c2 (M-6) + c3 (M-6)^2 - ln R - c4 R, then the ground on top multiplies it by exp(a1 y + a2)
    stable: { c1: 1.6858, c2: 0.9241, c3: -0.076, c4: 0.0057, a1: -0.89, a2: 0.66 },
    // Himalaya, North-East, Andaman and Nicobar: Akkar & Bommer (2010) with the coefficients of Bommer et al. (2012), reverse
    // faulting:  log10(cm/s²) = b1 + b2 M + b3 M² + (b4 + b5 M) log10 sqrt(Rjb² + b6²) + soil + fault
    active: { b1: 1.43525, b2: 0.74866, b3: -0.0652, b4: -2.7295, b5: 0.25139, b6: 7.74959, soil: 0.00766, fault: 0.07087 },
    // Both for stiff soil (ASSUMED everywhere: the map has no soil data; soft river mud shakes harder, rock less)
    unsafePgaG: 0.2, // g, about intensity VII: from here ordinary buildings are damaged, so people make for ground shaken less
    roadBlockPgaG: 0.2, // g, below this a road is never blocked
    roadBlockPgaFullG: 1.0, // g, at/above this the blocking probability reaches roadBlockMaxProb
    roadBlockMaxProb: 0.6,
    sWaveKmS: 3.5, // km/s, crustal S-wave speed: strong shaking arrives with it
    strikeDegDefault: 135, // fault direction (deg from north) when none is given; the Himalayan arc runs roughly NW-SE
  },
  flood: {
    // m per km the water surface falls away from the river while it spreads. ASSUMED, the slope of a large alluvial plain
    // (the Ganga itself falls about 0.06 to 0.1 m per km across Bihar); a higher river therefore also reaches farther
    lateralFallMPerKm: 0.1,
    alongRiverKm: 30, // ASSUMED: the river overflows along this much of its course up- and downstream of the chosen point
    snapKm: 25, // a tap this close to a mapped river is moved onto it
    originSearchKm: 2, // river cells must lie within this distance of the tapped origin
    unsafeDepthM: 0.3, // m: from about this depth a car floats and a person on foot can be swept away
  },
  cyclone: {
    categoryVmaxMS: [33, 43, 50, 58, 70], // Saffir-Simpson categories 1-5: the least sustained wind of each
    rmaxKmDefault: 40,
    snapKm: 40, // a tap this close to the coast is moved onto it
    hollandBDefault: 1.5,
    damagingWindMS: 25,
    windContoursMS: [25, 35, 50, 60],
    unsafeWindMS: 50, // m/s: ordinary houses come apart (Saffir-Simpson category 3); in less wind a sound building in the same town is shelter enough
    // ---- V2: moving storm ----
    translationKmhDefault: 20, // IMD: Bay of Bengal and Arabian Sea cyclones typically move 10-25 km/h
    leadHoursDefault: 24, // warning time between the alert and landfall (IMD issues a cyclone alert about 48 h and a warning about 24 h ahead; V2 used 12 h)
    galeWindMS: 20, // m/s: travel is unsafe from here (IMD gale >= 17.5 m/s; 20 m/s allows for gusts)
    decay: { vb: 13.7, alphaPerHour: 0.095, landfallReduction: 0.9 }, // Kaplan & DeMaria (1995), V_b = 26.7 kt
    // Peak surge on the coast (m) = the height the coast can produce in the worst storms x how much of it this strength raises.
    // The heights are the storm-surge risk zones of INCOIS (Indian National Centre for Ocean Information Services), middle of
    // each range: a long shallow shelf piles the water up, a steep one does not. [south, north, west, east, m], first match
    surgeCoasts: [
      [21, 23, 87.5, 90, 11.5], // Bengal, 10 to 13 m
      [20.2, 21.8, 86.3, 87.5, 6], // Paradip to Balasore, 5 to 7 m
      [15.8, 17.05, 80, 82.5, 6], // Bapatla to Kakinada, 5 to 7 m
      [9.2, 10.9, 78.5, 80.5, 4], // Pamban to Nagapattinam, 3 to 5 m
      [20, 24.5, 68, 73.2, 2.5], // Gujarat, 2 to 3 m
    ] as readonly (readonly [number, number, number, number, number])[],
    surgeElsewhereM: 2.25, // the other coasts, which INCOIS does not name: the middle of its moderate zone, 1.5 to 3 m (ASSUMED)
    surgeShare: [0.23, 0.35, 0.53, 0.78, 1], // by category: the Saffir-Simpson surge ranges as a share of the highest
    // m: people do not live at sea level. The elevation grid is about 18 km coarse and puts whole coastal cities at 0 m, so
    // the ground they live on starts at the first of these beside the shore. The grid also smears the hills behind a shore
    // over the shore itself (the beach at Puri stands at 60 m in it), so the mean height of a cell on the sea is taken as at
    // most the second. ASSUMED
    inhabitedGroundM: [1.5, 3],
    surgeDecayMPerKm: 0.35, // inland attenuation; Odisha 1999 (~7 m surge, reached 15-20 km inland)
  },
  earthRadiusKm: 6371.0088,
  // ---- Regional road-network model (values not given by the specification; every one is an assumption) ----
  roads: {
    snapDeg: 0.02, // vertices closer than this are one junction (the road skeleton is not topologically clean)
    maxAccessKm: 50, // a population cell farther than this from any road node is unreachable
    accessSpeedKmh: 15, // cell centre -> first road node
    roadSpeedKmh: 35, // congested evacuation speed on a national highway
    // persons/h one way through one skeleton edge. The map has only the main road of each corridor, so an edge stands for
    // about six parallel lanes out (the highway and the district roads beside it) at 1,700 vehicles an hour and six people
    // to a vehicle, buses and trucks included. ASSUMED
    roadCapacityPerHour: 60_000,
    shelterIntakeMinPerHour: 60_000, // persons/h a shelter can admit, at least (the gate is never slower than the road that feeds it)...
    shelterIntakeCapacityFractionPerHour: 0.25, // ...or this fraction of its nominal capacity per hour, whichever is larger
  },
  evac: {
    farShelterS: 4 * 3600, // s of driving: people whose nearest free shelter place is farther than this are reported (ASSUMED)
    // Warning to departure: a household hears, checks, packs and gathers. The median is this share of the warning. For a
    // day's warning that puts 95 of 100 on the way within 16 h, as in Odisha before Fani in 2019 (1.2 million people moved in
    // less than 24 h); for one hour, half within 15 minutes, as in the flash flood at Liulimiao, Beijing, in 2025 (43% of
    // 197 households left within 15 minutes and 61% within 30, but 21% took more than two hours or stayed).
    departShareOfWarning: 0.25,
    departMedianMaxS: 9 * 3600, // a longer warning than 36 h (Phailin, 2013) does not make people take longer
    // After an earthquake there is no warning. People whose homes are ruined gather what is left and go. ASSUMED, between the
    // 10 minutes in which half of Toyama's coast left before the Noto tsunami of 2024 and the first night
    noWarningMedianS: 3600,
    // Lognormal spread: wide when the warning is sudden (the Liulimiao survey), narrow when there is a day to organise it (the
    // response curves of the US Army Corps of Engineers), and in between by the logarithm of the warning
    departSpread: { shortS: 2 * 3600, short: 1.25, longS: 24 * 3600, long: 0.6 },
    // people whose homes are lost but whose town still stands go to a school or another sound building there: this long on the
    // way. ASSUMED. (For Fani in 2019 Odisha opened about 9,000 such shelters.)
    localMoveS: 1800,
    nodeJitterSigma: 0.25, // per-node, per-trial multiplicative departure noise
    trialJitterSigma: 0.2, // per-trial warning-efficacy noise shared by all nodes
    maxTimeS: 72 * 3600, // s, safety cap
    // A regional time is when this share of the people who get out are out. The very last of a million is an accident of the
    // tail of the departure curve and says nothing about the region.
    doneShare: 0.95,
    eventBudgetPerTrial: 60_000, // cohort-edge events per trial; the number of cohorts per node adapts to stay below it
    maxCohortsPerNode: 8,
    alternateRangeKm: 120, // a shelter is only proposed as an alternative to an overloaded one if it is this close
  },
} as const;

/** Group behaviour. About 70 % of pedestrians move in groups, mostly pairs (Moussaïd, Perozo, Garnier, Helbing, Theraulaz 2010). The split below is that finding rounded. */
export const GROUPS = {
  size1: 0.3,
  size2: 0.4,
  size3: 0.2, // size 4 takes the remaining 0.1
  spreadM: 1.0, // m, how far apart companions start
} as const;

export const CONTOUR = {
  densityLevels: [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0], // persons/m²
  drawInMs: 800,
  lineOpacity: 0.4,
} as const;

export const APP = {
  name: 'WayFarer R.E.S.C.U.E.',
  version,
  modelVersion: 'wayfarer-engine-6.0 (collision-free speed model, Tordeux et al. 2016 / SFPE door capacity / FMM routing on real wall geometry / people act on what they know and have seen)',
  /** The exhibition the project was made for: shown in Help (Exhibition details). */
  exhibition: {
    name: 'CBSE Science Exhibition 2026',
    theme: 'STEM for Science, Technology, and Innovation for a Sustainable and Viksit Bharat',
    subTheme: 'Mathematical Modelling and Computational Thinking',
    category: 'Category II (Classes 9–11)',
    school: 'Apeejay School, Saket, New Delhi',
    team: 'Nikhil Shukla and Hitarth Bisht (Class IX)',
  },
} as const;
