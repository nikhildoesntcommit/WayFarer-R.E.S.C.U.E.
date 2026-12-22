# Design decisions record

This file was `DEVIATIONS.md` up to version 4. It records every place where the build departs from the original written
specification (kept for history), every assumption that was added along the way, and what has and has not been verified.
Decisions taken under the current development plan are recorded at the end, in section F. Nothing in the app was changed
silently.

## A. Places where the build differs from the literal text

| # | Spec said | What was built | Why | Literal behaviour available? |
|---|---|---|---|---|
| 1 | Earthquake PGA attenuation coefficients as written | Retuned: a=-1.424, b=0.318, c=1.0, d=0.0606, e=0.7 (`MAP.earthquake.pgaCoefficients`) | The literal equation never exceeds ~0.082 g, even at M8 near the epicentre, so the 0.1 g damage threshold is never reached and every earthquake yields an empty footprint. A unit test proves this. | Yes: `specLiteralCoefficients` is kept in `constants.ts` |
| 2 | Agents move strictly by Weidmann speed | A body-separation push (`separationM`) stops agents collapsing onto one cell | Without it, density is meaningless and queues compress to a point | Set `separationM = 0` |
| 3 | Flood start/extent radii 2 km / 500 m | Widened to one grid cell (0.05° ≈ 5.5 km) | Sub-cell radii are not representable on the shipped grid | Needs the full-resolution data tier |
| 4 | Flood depth along a river | Priority-flood "bathtub" with connectivity to river cells; arrival time = (required level − start level)/rise rate | The spec gives no algorithm, only parameters | n/a |
| 5 | Grid of about 150 × 150 cells | 620 × 590 cells at 0.05° covering all of India | 150² cannot hold the country at a usable resolution; the same text elsewhere implies India-wide coverage | n/a |
| 6 | "Four buttons" on the map-path chooser | Three (earthquake, flood, cyclone) | Only three disasters are specified | n/a |
| 7 | Road network from OSM | Natural Earth major roads, snapped at 0.02°, contracted per scenario; contracted edges stand for corridors | OSM was unreachable at build time | Re-run `prepare-data` with real data |
| 8 | Camera heading from `alpha` | `webkitCompassHeading` where present, else `360 − alpha` | The literal use mirrors the plan on Android (alpha increases anticlockwise) | n/a |
| 9 | Road corridor / shelter intake capacities | 60 000 persons/h per corridor direction; shelter gate intake minimum 60 000 persons/h, or 25 % of shelter capacity per hour | The spec gives none; the first values tried (a few thousand/h) capped every run at the 72 h horizon | Tunable in `MAP.roads` |
| 10 | LLM polish | Can be disabled at build time with `VITE_DISABLE_LLM=1`; not in the offline precache | The model is a ~2 GB first-use download | n/a |

## B. Spec inconsistencies that needed a decision
* FMM: neighbour ordering and diagonal seeding are underspecified; the implementation is a first-order per-axis upwind scheme in `Float32` (`Math.fround`, which also fixed an `Infinity` bug).
* Weidmann goes negative past jam density; speed is clamped at a small positive floor.
* The "token bucket" for door capacity is unbounded in the text; implemented as a FIFO single-server queue with service time 1/(1.3·(w−0.3)).
* A Monte-Carlo test described a statistic that conflicts with lognormal pre-movement; the test asserts the lognormal's actual properties.
* The `slow_cluster` finding rule almost never fires with the specified thresholds; left as written.
* Camera: portrait focal length, gamma handedness and `object-fit: cover` mapping are unspecified; defaults chosen and unit-tested (`src/scan/__tests__`).

## C. Limits of the map path (read before using the numbers)
1. **Data is the fallback tier** (see README). Population is uniform within a district; elevation ~18 km; roads a skeleton; shelter capacity assumed at 10 % of town population.
2. The times rest on two assumed things more than on anything else: how long people take to leave after the warning (median 4 h, or a quarter of the warning if that is less) and how many people an hour a main road carries.
3. There is no building-collapse model. People hurt by the disaster itself are not counted, and an earthquake result says so.
4. The people who leave after the Bhuj earthquake of 2001 come out at about 0.24 million, against some 0.6 million made homeless: the damage shares are for ordinary housing today, and Kutch's rubble-stone houses were weaker.

## C2. V2 changes and the assumptions they add
| # | Change | Why / what is assumed |
|---|---|---|
| V1 | Fire is no longer a disc growing at 0.5 m/s. It is a t-squared design fire (alpha 0.0469 kW/s², fuel-limited at an assumed 5 MW), flames follow the burning area, and smoke spreads by Alpert's ceiling-jet speed through open space only (stops at walls, flows through doors). Smoke halves walking speed and harms by exposure time (dose rate falls with distance from the fire); people standing in smoke start to move after 5 s; people who are cut off keep accumulating dose. Constants are in `FIRE` (`constants.ts`). | The disc ignored walls and the 8 m cap was arbitrary. **This deviates from the written fire spec (§6.7).** Peak heat release, ceiling height and the dose times (60 s near the fire, 600 s at the thin edge) are ASSUMPTIONS, not calibrated; ISO 13571 gives the form, not these numbers |
| V2 | Cyclone moves (heading, forward speed, warning time); earthquake is a finite fault; flood is rain-driven | The V1 point-source footprints were static and wrong in shape |
| V3 | Plausibility refusals (flood rain vs climatology, quake Mmax vs seismic zone, cyclone must start at sea) | A Thar flood or a M8.5 in Pune is not a scenario. Climatology and zone boxes are hand-compiled and coarse |
| V4 | Only ordered or trapped people evacuate; the rest shelter in place. Shares in `orders.ts` (cyclone 100 % in surge, 50/25/8 % by wind; flood 100/60/20 % by depth; quake 70/35/10/2 % by MMI) | V1 evacuated the whole footprint (tens of millions) and drowned every shelter. **Shares are assumptions**, scaled to Fani 2019 (about 1.2 M moved of about 15 M exposed); they are not calibrated |
| V5 | Two-stage evacuation: travel to a refuge outside the footprint, then a capacity-constrained greedy assignment to shelters (range-limited, overflow shown against nearest) | Replaces the spec's "nearest shelter ignoring capacity" (see C3). Greedy, not optimal; a min-cost-flow would be better |
| V6 | Replay: hazard revealed by arrival time over ~10 s | Visibility. Plays as a still frame under "reduce motion" |
| V7 | Accessibility settings (text scale, high contrast, colour-blind palette, reduced motion, large targets), Help, example plan | Requested. Settings stay on the device (localStorage) |
| V8 | GitHub Pages build: base path, 404 fallback, `.nojekyll`, Actions workflow | Only the GitHub variant was built; iOS and Mac packaging were deliberately skipped |

## C3. V3 changes
| # | Change | Why / what is assumed |
|---|---|---|
| W1 | Companion groups (70 % in groups; sizes 1/2/3/4 = 30/40/20/10 %; 5 s gather time) | Independent individuals are unrealistic. The 70 % is Moussaïd 2010; the split of sizes and the gather time are ASSUMED |
| W2 | Shelter planning radius 4 h (was 10 h); beds only within range, otherwise "unhoused" (not piled on the nearest shelter); alternates proposed only within 120 km | V2 produced 2,754 % loads and redirects to another state |
| W3 | Map path calls the count "caught on the way", not casualties; default cyclone warning 24 h | The count is exposure on a road, not deaths; IMD warns about 24-48 h ahead |
| W4 | AI, in two parts. (a) A small neural network (11→32→32→3) trained on 1,672 random rooms run through this app's own simulator; it gives an instant estimate while marking and a cross-check on results. (b) The optional on-device language model returns, now only re-wording a deterministic, situation-specific summary, behind a number check | (a) is the part that is truly tuned to the app, but it learns the simulator, not reality; held-out error about 12 % on P95 (84 % of rooms within 20 %), only modestly better than a linear fit (14 %), partly because targets come from 40 simulated trials. Trained range is rooms up to about 1,400 people; larger crowds are flagged out of range. (b) is a general small model (Qwen2.5-0.5B), NOT fine-tuned; untested here because no WebGPU was available |
| W5 | The results and the report are one page with one time (the middle run) and one worst case (the 95th percentile). An ordinary small model (Qwen2.5-0.5B, on the device, installed on request; see Y15) writes the advice from notes that the app works out from the measurements; this replaces part (b) of W4 | No model small enough for a browser drew right conclusions from raw results, so the conclusions are the app's and the writing is the model's. A passage is left out if a figure, a name, a comparison or the advice differs from its note; on 20 December 2026 all 29 notes of eleven example buildings passed, mostly staying close to the wording of the note. Without the model only measurements are shown |
| W5 | Camera: crosshair aim (lens independent), median over 0.4 s, ± per corner; AR requests depth sensing and averages hits | The "hold still" gate was too strict; depth cannot be tested without hardware |
 the "last person out" time (P95/max) is dominated by the lognormal pre-movement tail, not by roads or shelters. Cut the warning delay and the numbers collapse; that sensitivity is real and is shown (36 h of warning gave zero casualties in the cyclone test).

## C4. V4 changes
| # | Change | Why / what is assumed |
|---|---|---|
| X1 | Movement: the collision-free speed model (Tordeux, Chraibi & Seyfried 2016) in continuous space replaces "speed from the Weidmann curve at the local density, walking cell to cell" | The specification's model could not represent an interior doorway, a furniture aisle or a queue that forms by itself. Starting values are the JuPedSim defaults. **Two numbers were calibrated here** (time gap 0.9 s instead of the published 1.06 s; lane-width factor 0.75) so that the emergent speed follows the Weidmann curve within about 16 % between 1 and 3.5 persons/m²; the body radii, wall-repulsion range (widened for the 0.1 s step) and squeeze speed are ASSUMED |
| X2 | Walls are exact segments with door openings cut out; the grid (now 0.25 m) is only for routing, with links closed where a wall passes | In V3 a 0.2 m wall blocked every 0.5 m cell it touched, eating up to 0.5 m of floor per wall, and a door was as wide as the cells it cleared |
| X3 | Every door (interior too) is limited to the SFPE capacity by one token per person; the spec's FIFO queue at exits is gone | Without the limit the model passes 1.8 to 2.2 persons per metre per second, more than the handbook; the handbook figure is kept as the cautious upper limit. Crowding can make a door slower than the figure |
| X4 | Pre-movement cut at the 99th percentile (z = 2.326); response presets drilled / typical / slow (medians 25 / 41 / 90 s) | The unbounded lognormal made the last person out later as the crowd grew, for no physical reason. The preset medians and sigmas are ASSUMED scenario values |
| X5 | Each trial draws multipliers for reaction time (lognormal sigma 0.3), walking speed (sd 7 %), door flow (sd 10 %) and time gap (sd 10 %), clamped to 0.7 to 1.4 | So the spread covers what is not known about the crowd, not only who stands where. Every sigma is ASSUMED |
| X6 | Trials are shared over Web Workers; 200 trials up to 1,200 people, then 240,000 / people, never fewer than 40 | Speed. The count depends only on the plan, so results stay reproducible; trial k is identical on any thread |
| X7 | "Queue time" at an exit is now the time a person spent moving slower than 35 % of their free speed within sight of that exit; exit flow while busy is reported beside its capacity | There is no explicit queue any more |
| X8 | People in a gap narrower than a body sidle through at 30 % speed; nobody starts in such a gap; routes prefer real aisles | Otherwise people who started between two desks 0.4 m apart stayed there for ever. The 30 % is ASSUMED |
| X9 | A scanned plan's outline is traced from its walls like a drawn one once edited; scans open in the editor | So a scan can be corrected with the same tools |
| X10 | Room scan: wall band 1.25 to 1.95 m, furniture band up to 1.1 m, depth used to 6 m and weighted by 1/distance⁴ relative to 2.5 m, wall lines by RANSAC (6 cm), squaring within 12°, doorways 0.6 to 3.2 m | Design choices tested only on simulated scans; none is tuned on a real device |
| X11 | Occupancy suggestions (0.5 to 10 m² per person by use) are rules of thumb | They are NOT taken from the National Building Code; the code's own table should be used where compliance matters. The sanity warnings (two exits above 50 people, 30 m travel distance) are round reminders, not statements of what a code requires |
| X12 | Current Chrome answers the motion-permission call with "prompt"; only an explicit "denied" now blocks the sensor scans | V3 treated anything but "granted" as blocked, which broke the walking scan in current Chromium |

## C5. 4.5 changes
| # | Change | Why / what is assumed |
|---|---|---|
| Y1 | Reaction: one lognormal delay for each room with a median of 6 s + 1.2 s for each metre of the side of a square of its floor area (times 0.5 for a practised drill, 3.5 for a slow response), times a building factor, plus a personal delay (median 2 s, sigma 0.5). People in the same room as a danger they can see start on that and not on the alarm; those near it start up to 1.5 s sooner, falling to nothing 8 m away. Replaces X4 and the 1 s + 0.25 s per metre of 20 December 2026 | Recorded school evacuations have mean delays of 8 to 40 s (Lovreglio et al. 2019, Table 12). The earlier values gave 2 to 3 s in a classroom, outside that range, and with them the doors looked more important than they are. The new ones give a classroom (48 m²) 14 s and a hall (300 m²) 27 s. The two coefficients are ASSUMED; the range they fall in is not |
| Y2 | Smoke: a two-zone layer in each room with doorway spill replaces the ceiling-jet front of V1 | The old front slowed people by a fixed half and did not depend on the size of the room. Plume from NISTIR 5516; soot and CO yields, radiated share and wall losses are ASSUMED |
| Y3 | Speed in smoke from optical density, dose from CO and hot gas | Purser (2003) and the FDS user guide. Nobody enters more than 10 kW/m² |
| Y4 | Corner scan: full rotation matrix, arm offset 0.3 m, weighted least-squares fit to right angles | Azimuth from alpha alone sheared rectangles when the phone was rolled. The arm length is ASSUMED |
| Y5 | The iPhone app, the one-spot trace and the calibration screen are removed | Owner's decision |
| Y6 | Estimator retrained on 1,929 rooms (1,543 for training, 386 held out), with classes of children and few crowds above 1,000 | Figures from the corrected model. Held out: 84 % of rooms within 20 % on P95, mean error 11 % (a linear fit: 51 % and 28 %) |
| Y7 | Y6 is replaced: estimator retrained on 1,566 buildings (1,253 for training, 313 held out) with two more inputs, the busiest exit and the busiest room | Held out: 92 % within 20 % on P95, mean error 8 % (a linear fit: 55 % and 26 %). About a fifth of the buildings are variations of the app's own examples, so it is at its best on those |
| Y8 | Density is averaged over a circle of radius 0.8 m round each person | Taken for one person alone, two people side by side read as a crush. ASSUMED |
| Y9 | A person judges the walk to another exit at their own walking speed, and its queue by what will be left when they arrive | The walk was taken at an adult's speed and the queue as it stood, so slow walkers crossed to an exit that could not pay them back, and a wider door could slow a building down |
| Y10 | A crowd that cannot stand on the floor it is given stops the run | The alternative, placing fewer people without saying so, gives a time for a different building |
| Y11 | Flood: a river within 25 km, along 30 km of which it overflows; the water surface falls evenly to the top of the bank over 40 km. Cyclone: a coast within 40 km. Earthquake: at most 150 km outside Indian land | A flood used to end at a fixed distance, and places with no river or coast were accepted. Distances ASSUMED |
| Y12 | Shelter places are given out over the whole road network, with no limit on the drive; people more than 4 hours from a free place are reported | With a limit, shelters stood empty while people were counted as having none |
| Y13 | The app talks to an Arduino Uno by USB only | Owner's decision: the project uses an Arduino, not an ESP board |
| Y14 | Four validation locks moved with engine 4.1: the wait at the nearer exit (now all time lost to other people, the one meaning of waiting), the two figures at a 0.2 s step (which breaks down, and is not used), and the fitted narrowing rate (-0.71; theory -0.5) | Rule 2 of CONTRIBUTING.md. Every verdict and every figure at the default settings stayed within its lock |
| Y15 | The on-device AI is Qwen2.5-0.5B again, in place of Qwen3.5-0.8B, on every device. If the page goes down with it loaded, it stays off until it is asked for | Owner's decision: it has to work on an iPhone, and how well it writes matters less. Peak graphics memory on the results page, measured in WebKit on a Mac: 947 MB against 2,322 MB. A true passage without a figure may be shown when no better one is written. 19 of 23 passages pass the fact check. Not measured on an iPhone |
| Y16 | The service worker asks the server for the page first, for at most 4 s, and falls back to the saved copy | The saved copy first meant that an update took several refreshes to appear |
| Y17 | After a scan: Furnishing (2D first, 3D by a switch, one plan), then People and hazards (2D only), then Final check, then the simulation | Owner's decision: the one page with the 3D room, people, ceiling and a link to the editor was hard to follow. The steps share their top bar and the button that leads on. A scanned room starts with one person per 1.5 m² of floor, to be changed at the second step |
| Y18 | A person is drawn as the circle the simulation moves (`CSM.radius`: 0.2 m for an adult), at the scale of the plan, and never under 1.5 px | A dot of a fixed size says nothing about how full a room or a doorway is. In a large building seen whole, true size would be too small to see |

## C6. Version 5 changes
Found in an audit of every formula against its source, hand calculations and recorded events.

| # | Change | Why / what is assumed |
|---|---|---|
| Z1 | Nobody starts inside somebody else: a person placed over another moves to the nearest free spot of the same area | Starting places were drawn independently, so a full room began with bodies overlapping. The model then read a crush that was not there (a hall of 200: 32.6 people packed too tightly, now 2.5) |
| Z2 | Routes are refreshed with the crowd as it stands in every plan | It was switched off when a plan had one exit and no inner doors. A crowd of 500 round a corner took a third longer than on the longer straight corridor; now 6 % longer |
| Z3 | Reaction times (Y1) and the crush limit of 4.7 people per m², the most the UK Guide to Safety at Sports Grounds allows in a standing area | Earlier values were quicker than any recorded drill, and the crush limit had no source |
| Z4 | Flood: rain falls on a catchment with an areal reduction, runs off by the SCS curve number, and the part of the hydrograph above the banks is what floods the land. The level is the lower of two: the one at which the plain holds that volume, and the one at which it carries that flow (Manning, n = 0.05, slope 1 in 10,000). The surface falls 0.1 m per km away from the river, and no place is deeper than the river has risen. Replaces the fall over 40 km in Y11 | Cells that the coarse elevation grid puts below the river were filled to the brim: 300 mm of rain at Patna put the city under 18.8 m of water. Now 1.1 m, and the flooded area goes from 8,275 to 2,173 km². Plain width, slope and n are ASSUMED within published ranges |
| Z5 | Cyclone: a coastal cell lies between 1.5 and 3 m, and a surge weakens by 0.35 m per km inland | The 18 km grid put whole cities at 0 m, and the beach at Puri at 60 m. ASSUMED |
| Z6 | Who leaves home: replaces the shares in V4. See `ORDERS` in `orders.ts` | Set to the scale of real events. A category 4 cyclone at Puri: 1.48 million (Fani 2019: 1.2 to 1.55 million). At Gopalpur: 1.1 million (Phailin 2013: about 1 million). They are fitted to totals, so the totals do not test them |
| Z7 | People whose town still stands go to a sound building there and do not drive. Only those in deep water, very strong wind or strong shaking leave by road | Everybody used to drive to another town. For Fani, Odisha opened about 9,000 local shelters |
| Z8 | Leaving home takes a median of 4 h, or a quarter of the warning if that is less. Replaces 30 min | The slow response curve used in the hurricane studies of the US Army Corps of Engineers. The share of the warning is ASSUMED |
| Z9 | A road edge carries 60,000 people an hour each way: the map has only the main road of each corridor, so an edge stands for about six lanes | ASSUMED |
| Z10 | A regional time is when 95 of 100 of the people who get away are safe | The last one of a million is an accident of the tail of the curve |
| Z11 | "Still in the danger area when it arrives" replaces "caught on the way" (W3), and people cut off by blocked roads are counted apart | The count is of people in danger, not of deaths |
| Z12 | What would change the result is found by running it again with one thing altered, for the same people and the same trials, and shown as a chart | A suggestion taken from thresholds could not say what it was worth. In the classroom block, widening the busiest exit by half saves 2 s of 78, because the queue moves back to a classroom door |
| Z13 | The AI writes from a short card for each finding: what was tried, what came out, what follows. Beside it stand two or three examples of such a card and a passage about another building. A passage with a number or an exit that is not on the card is written again | Qwen 2.5 with 0.5 billion parameters was tried three ways. Given all the figures and asked to reason, it wrote fluently and was mostly wrong. Given the finding in sentences, it copied about half of them word for word. From cards it writes its own prose and is mostly right; a passage can still be vague or muddled. So cause and effect come from the simulation, and the wording comes from the AI. It can be wrong, and the page says so |
| Z14 | Estimator retrained on 2,111 buildings run through the corrected engine (1,689 for training, 422 held out), 91 of them with very large crowds. Replaces Y7 | Held out: 87 % within 20 % on P95, mean error 11 % (a linear fit: 48 % and 38 %) |
| Z15 | People walking the same way steer each other only to the side, not back along the route (Xu, Chraibi, Tordeux & Zhang 2019, section 3.2); the full push stays for somebody coming the other way and where two cannot pass | With the full push people in a queue paced to and fro: in a full classroom a person turned round 3.6 times in 10 s and half of the distance walked was wasted. Now 0.75. Without the two exceptions people jammed between rows of seats and where two crowds meet. Evacuation times stay within a few per cent; the speed-density curve and the crowd round a corner come closer to their references |
| Z16 | Somebody touching a wall walks along it, whatever pushes them. Somebody who has got nowhere for 8 s, with at least four people around them heading for another exit and at least twice as many as for their own, turns round and goes with them, if they expect that to take no longer than they have been held up (ASSUMED, `giveWayAfterS`, `streamM`) | Two people could wedge each other between a wall and a door for half a minute in an empty hall, and a handful pushed against a stream of hundreds in the stadium stand for over three minutes. Worst cases before and after: place of worship 152 and 127 s, stadium 250 and 187 s, assembly hall 123 and 111 s. The stadium by hand: 760 people through two 2.4 m doors is 139 s, and about 17 s to start. The last condition keeps people going who leave a long queue for a quiet exit: 1,000 people with two exits are out in 621 s, not 735 |
| Z17 | A person crawling in a queue decides again every 0.3 s, not every third step | The same at the step the app uses. At twice that step a person could move 1 m at once, past the corner of a wall, and block a doorway from inside it: in version 4 the last person came out after 264 s instead of 108 s. Now 107 s instead of 106 s |
| Z18 | Validation locks moved with engine 5.0, every one because of Z1 to Z17: speeds at 2 to 3.5 persons/m², the 0.2 s step, the two-exit choice (621 s, was 736), the flows through a passage, and the figures that rest on reaction times and starting places. The corner case is still a published deviation, and no case changed its verdict | Rule 2 of CONTRIBUTING.md |

## D. Not verified
* Real phone camera + gyroscope (Android and iOS). Only a synthetic camera stream and emulated orientation events in Chromium.
* The corner scan and the depth scan (WebXR depth, hit-test rays) on any real phone. Simulated rooms and stand-in sensors only.
* The building model against any real evacuation or drill. `VALIDATION.md` is verification against hand calculations and published curves.
* Timing on a phone: the trial costs in `VALIDATION.md` are from one desktop computer.
* Any calibration of the evacuation model against real events.
* An independent audit against the original specification was started and never completed.

## E. Verified
V4: 162 unit tests and 30 browser tests (Chromium), type-check and ESLint all pass; `npm run validate` regenerates `VALIDATION.md`. The estimator was retrained on 1,333 rooms run through the V4 engine (1,066 for training, 267 held out; on the held-out rooms its P95 is within 20 % of the simulation for 89 % of them, and its mean error is 9.6 %).

V3 and earlier: 119 unit tests (V3) (engine, findings, camera geometry, disasters, evidence, demo plan), type-check, ESLint, and Playwright in Chromium: draw → simulate → results; map earthquake M7 at Delhi → population > 0 → simulate → results; scan without a camera shows an error and "Use draw mode"; offline reload including the map; what-if; report JSON and print-to-PDF; phone-width layout without horizontal overflow; V2: Thar flood refused, Patna rain flood, moving cyclone with replay clock, inland cyclone refused, no great quake on the peninsula, settings persistence, Help authors, example plan. Build verified both at `/` and at a `/wayfarer-rescue/` base.

## F. Decisions under the development plan (after version 4)

| # | Decision | Why |
|---|---|---|
| F1 | Code is licensed under Apache 2.0 and documentation under CC BY 4.0 (GOV-01) | The plan's recommended choice; openness is central to the claim of a re-runnable validation record. The owner can still change it before the first public release |
| F2 | The report's "Analyst" and "Mentor" lines became "Prepared by", "Checked by" and "Approved by" with dates (REP-02). Names typed in version 4 are carried over (analyst to prepared by, mentor to checked by) | A product document needs the roles a reviewed document carries |
| F3 | Exhibition wording (theme, sub-theme, category, "PATH A / B / C") was removed from the interface; the origin of the project is told once in Help under History and in the README (DOC-07). The exhibition build itself is preserved under the tag `exhibition-2026` | The product must not read as a competition entry |
| F4 | The example plan is now called "Example: hall with four side rooms" | Same reason |
