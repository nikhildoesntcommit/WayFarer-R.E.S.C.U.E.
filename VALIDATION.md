# What was measured: wayfarer-engine-4.0 (collision-free speed model, Tordeux et al. 2016 / SFPE door capacity / FMM routing on real wall geometry / queue-aware exit choice)

This file is written by `npm run validate`, and continuous integration fails if it is out of date. Every number below was produced by running the simulator in this repository;
nothing here is copied from a paper or estimated. The same cases are asserted in `src/engine/__tests__/validation.test.ts`.

**What this is not.** These are checks of the model against itself, against hand calculations and against published
reference values. The model has **not** been compared with a filmed evacuation of a real building, and no figure here
is a claim about any real building. Several cases follow the idea of the RiMEA guideline test cases; that is not a claim of RiMEA conformance.

## 1. Free walking speed

One person, 41.3 m corridor, free speed 1.33 m/s: **31.04 s** (hand calculation 31.04 s; RiMEA test 1 accepts 26 to 34 s for 40 m).
Same corridor marked as stairs (speed factor 0.5): **62.07 s** (hand calculation 62.07 s).

## 2. Flow through a door

200 people in a 12 m room, one door. Steady flow between the 20th and the 180th person out.

| Door width (m) | SFPE capacity (p/s) | Flow with the SFPE limit (p/s) | Flow the movement model gives on its own (p/s) | ...per metre of width (p/m/s) |
|---|---|---|---|---|
| 0.8 | 0.65 | 0.65 | 1.51 | 1.89 |
| 1.0 | 0.91 | 0.91 | 2.02 | 2.02 |
| 1.2 | 1.17 | 1.17 | 2.66 | 2.22 |
| 1.8 | 1.95 | 1.95 | 3.96 | 2.20 |
| 2.4 | 2.73 | 2.73 | 5.14 | 2.14 |

Reading: with the limit on (the setting the app uses) a door passes exactly its handbook capacity when a crowd is waiting, and never more.
Without the limit the model lets more people through than the handbook does. Laboratory bottleneck experiments also report more than the
handbook figure (roughly 1.3 to 2.2 persons per metre per second depending on the study), so the app keeps the handbook limit as the cautious choice.

## 3. Speed against density

4 m wide corridor, 4 m long measuring area, sampled every 2 s. Weidmann (1993) is the curve the previous engine imposed directly; here speed is not imposed, it comes out of the spacing rule.

| Density (p/m²) | Measured speed (m/s) | Weidmann speed (m/s) | Samples |
|---|---|---|---|
| 1.0 | 1.22 | 1.06 | 55 |
| 1.5 | 0.93 | 0.81 | 112 |
| 2.0 | 0.58 | 0.61 | 48 |
| 2.5 | 0.42 | 0.45 | 29 |
| 3.0 | 0.31 | 0.33 | 9 |
| 3.5 | 0.21 | 0.23 | 6 |

Reading: the model is close to Weidmann at low density and differs at higher density. Published speed-density curves differ from one another by a similar amount, so this is recorded, not tuned away.

## 4. Sensitivity to the time step and the grid

Reference: 200 people, two exits, step 0.1 s, cell 0.25 m: last person out 105.7 s, mean time 52.0 s, split 118 / 82.

| Time step (s) | Cell (m) | Last person out (s) | Change | Mean time (s) | Change | Split between the exits |
|---|---|---|---|---|---|---|
| 0.05 | 0.25 | 112.8 | 6.8% | 52.3 | 0.6% | 113 / 87 |
| 0.1 | 0.125 | 105.5 | -0.2% | 52.4 | 0.8% | 119 / 81 |
| 0.1 | 0.5 | 104.4 | -1.3% | 51.9 | -0.1% | 119 / 81 |
| 0.1 | 0.75 | 104.2 | -1.5% | 51.6 | -0.7% | 119 / 81 |

## 5. Walls, interior doors and corners

- 120 people in a room whose only way out is through a 0.9 m interior door into the next room: flow through the building 0.76 p/s (SFPE capacity of that door 0.78 p/s), 120 out, 0 left inside, 0 wall crossings.
- 20 people round the corner of an L-shaped corridor 2 m wide: 20 out, 0 wall crossings, last out at 28.1 s.

## 6. Cost of a trial

Timings depend on the machine, so they are not in this file (which must come out the same wherever it is generated).
They are recorded per device in `docs/bench/` by `npm run bench` and by Diagnostics -> Measure this device in the app.

## 7. Component tests from the published verification suites

Each case below is taken from a published verification suite (which test, and which tests have no case yet, is in
`docs/vv/matrix.md`). "Met" means the simulator did what the test expects. A case marked "known deviation" is one the
model does not meet; it stays in the list, with the reason, until it does.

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

*Case `premovement-distribution`, analytical.* Ten people, 300 trials, for each response setting (drilled, typical, slow): the reaction times drawn are compared with the stated lognormal cut at its 99th percentile (Kolmogorov-Smirnov distance).

- Expected: distance below 0.036 (the 1-in-1,000 limit for 3000 draws); nobody later than the cut; about 1 % exactly at the cut.
- Measured: drilled: distance 0.018, latest 80 s (cut 80 s), 1.2 % at the cut; typical: distance 0.018, latest 209 s (cut 209 s), 1.2 % at the cut; slow: distance 0.018, latest 579 s (cut 579 s), 1.2 % at the cut.
- **Met.**

### Walking speeds follow the stated distribution for each kind of person

*Case `demographics`, analytical.* 100 people of each kind (adult, child, older adult, wheelchair user) in a 100 m square room, 30 trials: free walking speeds against the stated truncated normal distributions.

- Expected: distance below 0.036 for each kind; every speed inside the stated range.
- Measured: adult: distance 0.031, range 0.80 to 1.80 m/s (allowed 0.80 to 1.80); child: distance 0.011, range 0.40 to 1.40 m/s (allowed 0.40 to 1.40); elderly: distance 0.014, range 0.40 to 1.20 m/s (allowed 0.40 to 1.20); wheelchair: distance 0.013, range 0.31 to 1.09 m/s (allowed 0.30 to 1.10).
- **Met.**

### Movement round a corner without crossing a wall

*Case `corner`, analytical.* Twenty people, 1 m/s, immediate response, start in a 2 m by 4 m area at one end of an L-shaped corridor 2 m wide.

- Expected: all 20 pass the corner; no step crosses a wall.
- Measured: 20 out, 0 left inside, 0 wall crossings, last out at 24.9 s.
- **Met.**

### Flow through a 1 m exit does not exceed the limit

*Case `exit-flow-limit`, analytical.* 100 people (2.5 persons/m²) in an 8 m by 5 m room with a 1 m exit in the middle of a 5 m wall. Limit of the IMO test: 1.33 persons/s. The app holds a door to its SFPE capacity, which for 1 m is lower.

- Expected: never above 1.33 persons/s; with the door limit on, not above the door's capacity of 0.91 persons/s.
- Measured: 0.91 persons/s over the whole period, 1.00 in the busiest 5 s (door limit on). With the limit off the movement model alone gives 2.08 persons/s, which is why the limit is kept on.
- **Met.**

### People use the exit they were allocated

*Case `exit-allocation`, analytical.* A corridor with twelve rooms and 23 people. Rooms 1 to 4 and 7 to 10 are allocated the main exit, the others the secondary exit. (Room and corridor sizes chosen here: rooms 3 m square, corridor 2 m by 18 m.)

- Expected: all 23 leave by their allocated exit.
- Measured: 23 of 23 out, 0 by the wrong exit (5 of them would have chosen the other exit if left to themselves).
- **Met.**

### An exit that closes is not used

*Case `dynamic-exit`, analytical.* One person, 1 m/s, in a 10 m by 15 m room, the same distance from two 1 m exits. Exit 1 becomes unavailable after 1 s. 60 trials.

- Expected: exit 1 is never used; the person always gets out by exit 2.
- Measured: exit 1 used 0 times in 60 trials (the person had first chosen it in 38); out in 60.
- **Met.**

### Closing two of four exits roughly doubles the time to empty a large room

*Case `large-room-doors`, emergent.* 1,000 people spread evenly over a 30 m by 20 m room with four 1 m exits; everyone uses the nearest exit. Then exits 1 and 2 are closed. (Room size chosen here; the published figure gives four 1 m exits.)

- Expected: about twice as long with two exits (accepted here: 1.7 to 2.3 times).
- Measured: 304 s with four exits, 555 s with two: 1.82 times.
- **Met.**

### Most people take the nearer exit, some the farther one

*Case `two-exit-choice`, emergent.* 1,000 people fill the left of a 30 m by 20 m room at about 3.4 persons/m². Two 1 m exits on one wall, exit 1 nearer to the crowd, exit 2 five metres beyond it.

- Expected: the nearer exit is preferred and a queue forms there; some people use the farther exit instead.
- Measured: 63 % by the nearer exit (mean wait there 326 s), 37 % by the farther; all 1000 out in 701 s.
- **Met.**

### A wider passage passes more people

*Case `bottleneck-width`, emergent.* 150 people leave a 10 m square room through a passage 4 m long into a second room. Passage 0.8, 1.0 and 1.2 m clear. No door limit applies to a passage between walls, so this is the movement model alone.

- Expected: flow rises with width.
- Measured: 0.8 m: 0.79 persons/s (0.99 per metre); 1.0 m: 1.00 persons/s (1.00 per metre); 1.2 m: 1.55 persons/s (1.29 per metre).
- **Met.**

### A longer passage takes longer to clear the room behind it

*Case `bottleneck-length`, emergent.* 150 people leave a 10 m square room through a passage 1.0 m clear: once 0.4 m long (a doorway), once 4 m long (a short corridor).

- Expected: the room empties later through the long passage.
- Measured: room empty at 117.0 s through the doorway (1.30 persons/s), 149.5 s through the corridor (1.00 persons/s).
- **Met.**

### Two identical passages in a row

*Case `bottleneck-series`, emergent.* 150 people cross three 10 m square rooms joined by two identical passages (1.0 m clear, 0.4 m long). The published test asks for the numbers in each room and the flows to be reported.

- Expected: everyone gets through; the second passage cannot pass more than the first delivers.
- Measured: first passage 1.34 persons/s, second 1.22 persons/s; at most 27 people in the middle room at once; all out at 144 s.
- **Met.**

### A large crowd round a corner takes between the shortest and the longest straight route

*Case `crowd-corner`, emergent.* 500 people start in a 30 m by 6 m area and walk a 6 m wide corridor: straight for 34 m, round a right-angle corner (34 m along the inside, 46 m along the outside), straight for 46 m. (The start area is longer than in the published figure so that people do not start overlapping.)

- Expected: the corner result lies between the two straight results.
- Measured: 111.0 s straight (34 m), 161.9 s round the corner, 121.3 s straight (46 m).
- **NOT met (known deviation).** The crowd takes much longer round the corner than along either straight corridor. Everyone follows the shortest route, which hugs the inside of the corner, so the crowd uses a fraction of the corridor width there. Published as a limit of the current model; ENG-06 (routing that takes congestion into account) and ENG-04 (calibration against corner experiments) address it.

### Flow is lower in a very dense crowd than in a moderately dense one

*Case `flow-density`, emergent.* A column of people walks along a corridor 4 m wide towards an opening of varying width; speed and density are measured in a 4 m long area in steady conditions, the way corridor experiments are evaluated.

- Expected: speed falls as density rises; the flow at the highest density is below the flow at a moderate density.
- Measured: flow peaks at 1.40 persons/m/s at 1.5 persons/m² and is 0.75 at 3.5 persons/m²; speeds 1.22 m/s at 1.0, 0.93 m/s at 1.5, 0.58 m/s at 2.0, 0.42 m/s at 2.5, 0.31 m/s at 3.0, 0.21 m/s at 3.5.
- **Met.**

## Model settings in force

- time gap T = 0.9 s, body radius adult 0.2 m, neighbour repulsion 8 / 0.1 m, wall repulsion 5 / 0.05 m
- time step 0.1 s, navigation cell 0.25 m
- pre-movement: lognormal, median 41 s, sigma 0.7, cut at the 99th percentile
