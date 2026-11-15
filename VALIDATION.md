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

## Model settings in force

- time gap T = 0.9 s, body radius adult 0.2 m, neighbour repulsion 8 / 0.1 m, wall repulsion 5 / 0.05 m
- time step 0.1 s, navigation cell 0.25 m
- pre-movement: lognormal, median 41 s, sigma 0.7, cut at the 99th percentile
