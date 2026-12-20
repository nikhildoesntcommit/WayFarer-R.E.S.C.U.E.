# What was measured: wayfarer-engine-4.0 (collision-free speed model, Tordeux et al. 2016 / SFPE door capacity / FMM routing on real wall geometry / queue-aware exit choice)

This file is written by `npm run validate`, and continuous integration fails if it is out of date. Every number below was produced by running the simulator in this repository;
nothing here is copied from a paper or estimated. The same cases are asserted in `src/engine/__tests__/validation.test.ts`.

**What this is not.** These are checks of the model against itself, against hand calculations and against published
reference values. The model has **not** been compared with a filmed evacuation of a real building, and no figure here
is a claim about any real building. Several cases follow the idea of the RiMEA guideline test cases; that is not a claim of RiMEA conformance.

## 1. Free walking speed

One person, 41.2 m corridor, free speed 1.33 m/s: **30.98 s** (hand calculation 30.98 s; RiMEA test 1 accepts 26 to 34 s for 40 m).
Same corridor marked as stairs (speed factor 0.5): **61.95 s** (hand calculation 61.95 s).

## 2. Flow through a door

200 people in a 12 m room, one door. Steady flow between the 20th and the 180th person out.

| Door width (m) | SFPE capacity (p/s) | Flow with the SFPE limit (p/s) | Flow the movement model gives on its own (p/s) | ...per metre of width (p/m/s) |
|---|---|---|---|---|
| 0.8 | 0.65 | 0.65 | 1.50 | 1.88 |
| 1.0 | 0.91 | 0.91 | 2.18 | 2.18 |
| 1.2 | 1.17 | 1.17 | 2.60 | 2.17 |
| 1.8 | 1.95 | 1.95 | 3.93 | 2.18 |
| 2.4 | 2.73 | 2.73 | 5.11 | 2.13 |

Reading: with the limit on (the setting the app uses) a door passes exactly its handbook capacity when a crowd is waiting, and never more.
Without the limit the model lets more people through than the handbook does. Laboratory bottleneck experiments also report more than the
handbook figure (roughly 1.3 to 2.2 persons per metre per second depending on the study), so the app keeps the handbook limit as the cautious choice.

## 3. Speed against density

4 m wide corridor, 4 m long measuring area, sampled every 2 s. Weidmann (1993) is the curve the previous engine imposed directly; here speed is not imposed, it comes out of the spacing rule.

| Density (p/m²) | Measured speed (m/s) | Weidmann speed (m/s) | Samples |
|---|---|---|---|
| 1.0 | 1.20 | 1.06 | 55 |
| 1.5 | 0.92 | 0.81 | 112 |
| 2.0 | 0.58 | 0.61 | 48 |
| 2.5 | 0.40 | 0.45 | 22 |
| 3.0 | 0.31 | 0.33 | 19 |
| 3.5 | 0.20 | 0.23 | 10 |

Reading: the model is close to Weidmann at low density and differs at higher density. Published speed-density curves differ from one another by a similar amount, so this is recorded, not tuned away.

## 4. Numerical convergence: time step, grid, trials and seeds (VV-03)

200 people, two exits (1.2 m and 0.9 m), no reaction time. Every setting is run on the same 16 seeds and averaged, so
a difference between settings is the discretisation error, with its 95 % interval, not the trial-to-trial chaos of one crowd.

| time step (s) | Mean time out (s) | Last person out (s) |
|---|---|---|
| 0.2 | 53.6 | 222.6 |
| 0.1 | 52.0 | 107.0 |
| 0.05 | 51.9 | 107.6 |

Default against the finest: mean time 0.1 % ± 0.2 %, last person out -0.5 % ± 0.9 %. Observed order of convergence: mean within noise, last out within noise.

| navigation cell (m) | Mean time out (s) | Last person out (s) |
|---|---|---|
| 0.5 | 52.1 | 107.3 |
| 0.25 | 52.0 | 107.0 |
| 0.125 | 52.0 | 106.6 |

Default against the finest: mean time -0.0 % ± 0.3 %, last person out 0.3 % ± 1.5 %. Observed order of convergence: mean within noise, last out within noise.

Reading: at the default step (0.1 s) and the default cell (0.25 m) the answer has converged: halving either changes it by less than the plan's 3 % tolerance. At 0.2 s the model breaks down (the last person is out after 223 s instead of about 107 s): the collision-free model needs a step no longer than 0.1 s, and the app offers no other.

Trials: the same room as the app runs it (reaction times and the per-trial uncertainty on): the 95th percentile of the time the last person leaves, and its 95 % interval, from the same seed with more trials.

| Trials | 95th percentile (s) | Half-width of its interval (s) |
|---|---|---|
| 40 | 132.9 | 6.92 |
| 80 | 132.0 | 4.68 |
| 160 | 131.6 | 2.02 |
| 320 | 132.1 | 1.59 |

The half-width falls as trials^-0.76 (theory: trials^-0.5).

Seeds: 200 trials each from five master seeds give 133.5, 135.0, 135.1, 133.5, 131.0 s; every interval overlaps every other.
Determinism across browser engines is checked separately: the golden results are identical in Chromium, Firefox, WebKit and Node (ENG-16).

## 5. Walls, interior doors and corners

- 120 people in a room whose only way out is through a 0.9 m interior door into the next room: flow through the building 0.77 p/s (SFPE capacity of that door 0.78 p/s), 120 out, 0 left inside, 0 wall crossings.
- 20 people round the corner of an L-shaped corridor 2 m wide: 20 out, 0 wall crossings, last out at 26.1 s.

## 6. Cost of a trial

Timings depend on the machine, so they are not in this file (which must come out the same wherever it is generated).
They are recorded per device in `docs/bench/` by `npm run bench` and by Diagnostics -> Measure this device in the app.

## 7. Component tests from the published verification suites

Each case below is taken from a published verification suite, or is one of the development plan's own analytical
cases checked against a hand calculation (which test, and which tests have no case yet, is in
`docs/vv/matrix.md`). "Met" means the simulator did what the test expects. A case marked "known deviation" is one the
model does not meet; it stays in the list, with the reason, until it does.

### A crowd waiting at a door drains at the door's capacity

*Case `door-drain`, analytical.* 60 people packed in front of a 1 m door, no reaction time. Hand calculation: once the queue stands, one person leaves every 1/c seconds, c being the SFPE capacity of the door; the 10th to the 50th person take 40/c.

- Expected: 44.0 s from the 10th to the 50th person (40 / 0.91 persons/s), within 2 %.
- Measured: 44.0 s (0.1 % off).
- **Met.**

### A door fed at a known rate: a queue forms only when people arrive faster than it serves

*Case `served-queue`, analytical.* 50 people released one at a time just inside a 1 m door, first at twice the door's capacity, then at half of it. Hand calculation: at twice the capacity they leave one every 1/c; at half, at the rate they were released, with no queue.

- Expected: 10th to 40th person: 33.0 s when fed faster than the door serves, 65.9 s when fed more slowly; each within 2 %.
- Measured: 33.1 s (0.4 % off) and 66.6 s (1.0 % off).
- **Met.**

### Keeping an assigned walking speed in a corridor

*Case `corridor-speed`, analytical.* One person, assigned 1 m/s, walks 40 m along a corridor 2 m wide; repeated with the corridor at 45 degrees to the grid and on a coarser and a finer grid.

- Expected: 40.0 s, within 2 % at either angle and on any grid.
- Measured: 40.00 s at 0 degrees, 40.00 s at 45 degrees; 40.00 s on 0.5 m cells, 40.00 s at 45 degrees on 0.125 m cells.
- **Met.**

### People start to move at their assigned time

*Case `premovement-assigned`, analytical.* Ten people in an 8 m by 5 m room with a 1 m exit, given start times of 10, 20, ... 100 s (evenly spread over 10 to 100 s).

- Expected: nobody moves before their time; everyone is moving within one recording interval (0.5 s) of it.
- Measured: earliest start 0.0 s relative to the assigned time, latest 0.0 s after it.
- **Met.**

### Reaction times follow the stated distribution

*Case `premovement-distribution`, analytical.* The reaction time of a room (3,000 trials for each of drilled, typical and slow) and the further delay of each person in it (3,000 draws), each compared with the lognormal stated for a room of that size, cut at the 99th percentile (Kolmogorov-Smirnov distance).

- Expected: distance below 0.036 (the 1-in-1,000 limit for 3000 draws); nobody later than the cut; about 1 % exactly at the cut.
- Measured: drilled: distance 0.015, latest 2 s (cut 2 s), 1.2 % at the cut; typical: distance 0.015, latest 4 s (cut 4 s), 1.2 % at the cut; slow: distance 0.015, latest 20 s (cut 20 s), 1.2 % at the cut; person: distance 0.021, latest 3 s (cut 3 s), 0.8 % at the cut.
- **Met.**

### Walking speeds follow the stated distribution for each kind of person

*Case `demographics`, analytical.* 100 people of each kind (adult, child, older adult, wheelchair user) in a 100 m square room, 30 trials: free walking speeds against the stated truncated normal distributions.

- Expected: distance below 0.036 for each kind; every speed inside the stated range.
- Measured: adult: distance 0.014, range 0.80 to 1.80 m/s (allowed 0.80 to 1.80); child: distance 0.023, range 0.40 to 1.39 m/s (allowed 0.40 to 1.40); elderly: distance 0.027, range 0.40 to 1.20 m/s (allowed 0.40 to 1.20); wheelchair: distance 0.010, range 0.30 to 1.10 m/s (allowed 0.30 to 1.10).
- **Met.**

### Movement round a corner without crossing a wall

*Case `corner`, analytical.* Twenty people, 1 m/s, immediate response, start in a 2 m by 4 m area at one end of an L-shaped corridor 2 m wide.

- Expected: all 20 pass the corner; no step crosses a wall.
- Measured: 20 out, 0 left inside, 0 wall crossings, last out at 26.7 s.
- **Met.**

### Flow through a 1 m exit does not exceed the limit

*Case `exit-flow-limit`, analytical.* 100 people (2.5 persons/m²) in an 8 m by 5 m room with a 1 m exit in the middle of a 5 m wall. Limit of the IMO test: 1.33 persons/s. The app holds a door to its SFPE capacity, which for 1 m is lower.

- Expected: never above 1.33 persons/s; with the door limit on, not above the door's capacity of 0.91 persons/s.
- Measured: 0.91 persons/s over the whole period, 1.00 in the busiest 5 s (door limit on). With the limit off the movement model alone gives 1.91 persons/s, which is why the limit is kept on.
- **Met.**

### People use the exit they were allocated

*Case `exit-allocation`, analytical.* A corridor with twelve rooms and 23 people. Rooms 1 to 4 and 7 to 10 are allocated the main exit, the others the secondary exit. (Room and corridor sizes chosen here: rooms 3 m square, corridor 2 m by 18 m.)

- Expected: all 23 leave by their allocated exit.
- Measured: 23 of 23 out, 0 by the wrong exit (4 of them would have chosen the other exit if left to themselves).
- **Met.**

### An exit that closes is not used

*Case `dynamic-exit`, analytical.* One person, 1 m/s, in a 10 m by 15 m room, the same distance from two 1 m exits. Exit 1 becomes unavailable after 1 s. 60 trials.

- Expected: exit 1 is never used; the person always gets out by exit 2.
- Measured: exit 1 used 0 times in 60 trials (the person had first chosen it in 39); out in 60.
- **Met.**

### Closing two of four exits roughly doubles the time to empty a large room

*Case `large-room-doors`, emergent.* 1,000 people spread evenly over a 30 m by 20 m room with four 1 m exits; everyone uses the nearest exit. Then exits 1 and 2 are closed. (Room size chosen here; the published figure gives four 1 m exits.)

- Expected: about twice as long with two exits (accepted here: 1.7 to 2.3 times).
- Measured: 294 s with four exits, 584 s with two: 1.99 times.
- **Met.**

### Most people take the nearer exit, some the farther one

*Case `two-exit-choice`, emergent.* 1,000 people fill the left of a 30 m by 20 m room at about 3.4 persons/m². Two 1 m exits on one wall, exit 1 nearer to the crowd, exit 2 five metres beyond it.

- Expected: the nearer exit is preferred and a queue forms there; some people use the farther exit instead.
- Measured: 66 % by the nearer exit (mean wait there 324 s), 34 % by the farther; all 1000 out in 732 s.
- **Met.**

### A wider passage passes more people

*Case `bottleneck-width`, emergent.* 150 people leave a 10 m square room through a passage 4 m long into a second room. Passage 0.8, 1.0 and 1.2 m clear. No door limit applies to a passage between walls, so this is the movement model alone.

- Expected: flow rises with width.
- Measured: 0.8 m: 0.79 persons/s (0.99 per metre); 1.0 m: 1.11 persons/s (1.11 per metre); 1.2 m: 1.56 persons/s (1.30 per metre).
- **Met.**

### A longer passage takes longer to clear the room behind it

*Case `bottleneck-length`, emergent.* 150 people leave a 10 m square room through a passage 1.0 m clear: once 0.4 m long (a doorway), once 4 m long (a short corridor).

- Expected: the room empties later through the long passage.
- Measured: room empty at 115.0 s through the doorway (1.31 persons/s), 131.5 s through the corridor (1.11 persons/s).
- **Met.**

### Two identical passages in a row

*Case `bottleneck-series`, emergent.* 150 people cross three 10 m square rooms joined by two identical passages (1.0 m clear, 0.4 m long). The published test asks for the numbers in each room and the flows to be reported.

- Expected: everyone gets through; the second passage cannot pass more than the first delivers.
- Measured: first passage 1.35 persons/s, second 1.18 persons/s; at most 35 people in the middle room at once; all out at 146 s.
- **Met.**

### A large crowd round a corner takes between the shortest and the longest straight route

*Case `crowd-corner`, emergent.* 500 people start in a 30 m by 6 m area and walk a 6 m wide corridor: straight for 34 m, round a right-angle corner (34 m along the inside, 46 m along the outside), straight for 46 m. (The start area is longer than in the published figure so that people do not start overlapping.)

- Expected: the corner result lies between the two straight results.
- Measured: 109.1 s straight (34 m), 159.8 s round the corner, 120.1 s straight (46 m).
- **NOT met (known deviation).** The crowd takes much longer round the corner than along either straight corridor. Everyone follows the shortest route, which hugs the inside of the corner, so the crowd uses a fraction of the corridor width there. Published as a limit of the current model. Congestion-aware routing (ENG-06) did not remove it: the measurement here is with it on. Calibration against the published corner experiments (ENG-04 with VV-11) is the next step.

### Flow is lower in a very dense crowd than in a moderately dense one

*Case `flow-density`, emergent.* A column of people walks along a corridor 4 m wide towards an opening of varying width; speed and density are measured in a 4 m long area in steady conditions, the way corridor experiments are evaluated.

- Expected: speed falls as density rises; the flow at the highest density is below the flow at a moderate density.
- Measured: flow peaks at 1.37 persons/m/s at 1.5 persons/m² and is 0.71 at 3.5 persons/m²; speeds 1.20 m/s at 1.0, 0.92 m/s at 1.5, 0.58 m/s at 2.0, 0.40 m/s at 2.5, 0.31 m/s at 3.0, 0.20 m/s at 3.5.
- **Met.**

## 8. Routing: path length against the exact shortest path

Twenty geometries whose shortest path can be worked out exactly by an independent method (a visibility graph over every
wall corner). The routing solver runs on the real 0.25 m grid of each plan. "Version 4" is the first-order, four-neighbour
solver the app used before; "now" is the second-order scheme on two stencils with exact diagonal steps past wall corners.
The reference path is that of a walker whose centre stays 0.15 m from every wall face (the clearance the movement
model itself keeps); the last column compares with a point that may touch the corners, which no person can do.

| Case | Exact length (m) | Version 4 error | Error now | Error now against a point walker |
|---|---|---|---|---|
| open floor, along the grid | 30.00 | +0.00 % | -0.04 % | -0.04 % |
| open floor, 14 degrees to the grid | 28.86 | +0.53 % | +0.20 % | +0.20 % |
| open floor, 27 degrees | 31.30 | +0.92 % | +0.21 % | +0.21 % |
| open floor, 37 degrees | 35.00 | +1.05 % | +0.04 % | +0.04 % |
| open floor, 45 degrees | 31.11 | +1.21 % | -0.03 % | -0.03 % |
| open floor, 63 degrees | 26.83 | +1.04 % | +0.24 % | +0.24 % |
| round the end of a wall, far side | 25.83 | +1.86 % | -0.37 % | +0.44 % |
| round the end of a wall, target close behind it | 19.47 | +1.61 % | -0.13 % | +1.40 % |
| past the end of a wall in a straight line | 20.02 | +0.11 % | -0.02 % | -0.02 % |
| through a door in line with it | 22.00 | +0.00 % | -0.08 % | -0.08 % |
| through a door, start and end well to either side | 26.08 | +1.72 % | +0.20 % | +0.20 % |
| through a door and back down the other side | 14.56 | +2.84 % | +0.59 % | +3.06 % |
| round a 6 m by 8 m block, target straight behind it | 22.36 | +2.40 % | +0.16 % | +0.89 % |
| round a block, target off to one side | 21.30 | +1.56 % | +0.38 % | +0.67 % |
| past the corner of a block | 23.30 | +1.48 % | +0.18 % | +0.79 % |
| along a U-shaped corridor 2 m wide (two right-angle turns) | 40.74 | +0.62 % | +0.06 % | +1.21 % |
| half-way round the U | 19.47 | +1.04 % | +0.17 % | +1.20 % |
| through two doors 12 m out of line | 42.20 | +1.97 % | -0.03 % | +1.32 % |
| round the inside corner of an L-shaped room | 23.69 | +1.67 % | +0.38 % | +0.95 % |
| round the corner of an L, shallow angle | 11.02 | +3.05 % | +0.83 % | +2.04 % |

Largest error now: **0.83 %** (version 4: 3.05 %). The release gate is 1.5 %.
What is left is mostly the grid itself: a path can only bend at a cell centre, which may be up to a cell away from the true corner.

## Model settings in force

- time gap T = 0.9 s, body radius adult 0.2 m, neighbour repulsion 8 / 0.1 m, wall repulsion 5 / 0.05 m
- time step 0.1 s, navigation cell 0.25 m
- reaction: one lognormal delay for each room (typical: median 1 s + 0.25 s for each metre of the side of a square of its floor area, sigma 0.2), plus a personal delay; each cut at the 99th percentile
