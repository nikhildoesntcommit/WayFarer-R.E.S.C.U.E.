# Verification and validation test matrix

Written by `npm run validate` from `src/engine/vv/matrix.ts`. Do not edit by hand.

Every test of the published verification suites is listed here with the automated case that runs it, or with the
reason it has no case yet and the task of the development plan that will supply one. Running a suite's tests is not
a claim of conformance with that suite: several tests cannot be run until the features they exercise exist.

**Sources.** NIST Technical Note 1822 (2013), section 3.1; IMO MSC.1/Circ.1533 (2016), annex 3; RiMEA guideline
version 4.1.2 (17 April 2026), annex. The texts were read on 16 November 2026. ISO 20414:2020 is not openly published
and has **not** been read; see its row.

## Summary

| Suite | Tests | Automated | Automated in part | No case yet | Not applicable |
|---|---|---|---|---|---|
| NIST TN 1822 | 17 | 8 | 0 | 9 | 0 |
| IMO MSC.1/Circ.1533 | 12 | 8 | 0 | 4 | 0 |
| RiMEA 4.1.2 | 19 | 11 | 1 | 7 | 0 |
| ISO 20414:2020 | 1 | 0 | 0 | 1 | 0 |
| Analytical (VV-04) | 5 | 3 | 0 | 2 | 0 |

## NIST TN 1822

| Test | What it checks | State | Case | Result of the case | Task | Note |
|---|---|---|---|---|---|---|
| Verif.1.1 | Pre-evacuation time distributions | Automated | `premovement-distribution` | met |  | Every distribution the app offers (three response settings). Start at the assigned time: premovement-assigned. |
| Verif.2.1 | Speed in a corridor | Automated | `corridor-speed` | met |  | At 0 and 45 degrees and on three grid sizes, as the test asks of grid-based models. |
| Verif.2.2 | Speed on stairs | No case yet |  |  | VERT-03 | The app has no stairs as objects yet, only floor marked as slow. That zone is checked in VALIDATION.md section 1; it is not this test. |
| Verif.2.3 | Movement around a corner | Automated | `corner` | met |  |  |
| Verif.2.4 | Assigned occupant demographics | Automated | `demographics` | met |  |  |
| Verif.2.5 | Reduced visibility against walking speed | No case yet |  |  | FIRE-07 | Walking speed in smoke follows Purser (2003) from the optical density of the smoke layer; it is unit-tested, but the published corridor has not been set up. |
| Verif.2.6 | Occupant incapacitation | No case yet |  |  | FIRE-06 | People take up a fractional effective dose of carbon monoxide and heat; it is unit-tested, but the published case has not been set up. |
| Verif.2.7 | Elevator usage | No case yet |  |  | VERT-09 | No lifts yet. The limitation is stated in Help. |
| Verif.2.8 | Horizontal counter-flows (rooms) | No case yet |  |  | ENG-20 | Everyone walks to an exit today; two crowds exchanging rooms cannot be set up. |
| Verif.2.9 | Group behaviours | No case yet |  |  | OCC-07 | Companions share a speed, a start time and an exit but are not held together; the test needs cohesive groups. |
| Verif.2.10 | People with movement disabilities | No case yet |  |  | ENG-07, VERT-05 | Needs a body that blocks a ramp it half fills, and ramps. |
| Verif.3.1 | Exit route allocation | Automated | `exit-allocation` | met |  |  |
| Verif.3.2 | Social influence | No case yet |  |  | OCC-05 | People tell those beside them about a blocked exit or a fire, and somebody held up by a crowd going the other way turns and goes with it. There is no term for simply following others: the experiments disagree on whether people follow a crowd or avoid it. |
| Verif.3.3 | Affiliation | Automated | `affiliation` | met |  |  |
| Verif.4.1 | Dynamic availability of exits | Automated | `dynamic-exit` | met |  |  |
| Verif.5.1 | Congestion (room, corridor, stair) | No case yet |  |  | VERT-02, VERT-04 | Needs a stair with its own flow characteristics. |
| Verif.5.2 | Maximum flow rates | Automated | `exit-flow-limit` | met |  |  |

## IMO MSC.1/Circ.1533

| Test | What it checks | State | Case | Result of the case | Task | Note |
|---|---|---|---|---|---|---|
| Test 1 | Maintaining set walking speed in corridor | Automated | `corridor-speed` | met |  |  |
| Test 2 | Maintaining set walking speed up staircase | No case yet |  |  | VERT-03 |  |
| Test 3 | Maintaining set walking speed down staircase | No case yet |  |  | VERT-03 |  |
| Test 4 | Exit flow rate | Automated | `exit-flow-limit` | met |  |  |
| Test 5 | Response duration | Automated | `premovement-assigned` | met |  |  |
| Test 6 | Rounding corners | Automated | `corner` | met |  |  |
| Test 7 | Assignment of population demographics parameters | Automated | `demographics` | met |  | Checked against the app's own stated distributions, not the ship-passenger table of the IMO guidelines. |
| Test 8 | Counterflow: two rooms connected via a corridor | No case yet |  |  | ENG-20 |  |
| Test 9 | Exit flow: crowd dissipation from a large public room | Automated | `large-room-doors` | met |  |  |
| Test 10 | Exit route allocation | Automated | `exit-allocation` | met |  |  |
| Test 11 | Staircase | No case yet |  |  | VERT-02, VERT-04 |  |
| Test 12 | Flow density relation | Automated | `flow-density` | met |  |  |

## RiMEA 4.1.2

| Test | What it checks | State | Case | Result of the case | Task | Note |
|---|---|---|---|---|---|---|
| Test 1 | Maintaining the specified walking speed in a corridor | Automated | `corridor-speed` | met |  | The 26 to 34 s window for 1.33 m/s is asserted in VALIDATION.md section 1. |
| Test 2 | Maintaining the specified walking speed up stairs | No case yet |  |  | VERT-03 |  |
| Test 3 | Maintaining the specified walking speed down stairs | No case yet |  |  | VERT-03 |  |
| Test 4 | Measurement of the fundamental diagram | Automated in part | `flow-density` | met | VV-11 | Measured in a 4 m corridor up to 3.5 persons/m², not in the 1000 m by 10 m corridor with periodic filling up to 6 persons/m² that the test describes. The comparison with experiments (VV-11) replaces it. |
| Test 5 | Premovement time | Automated | `premovement-assigned` | met |  |  |
| Test 6 | Movement around a corner | Automated | `corner` | met |  |  |
| Test 7 | Allocation of demographic parameters | Automated | `demographics` | met |  | Against the app's own stated distributions. |
| Test 8 | Parameter study (three-storey building) | No case yet |  |  | VERT-01, UQ-03 | Needs several storeys. The sensitivity analysis of UQ-03 supplies the parameter study. |
| Test 9 | Crowd of people leaving a large public space | Automated | `large-room-doors` | met |  |  |
| Test 10 | Allocation of escape routes | Automated | `exit-allocation` | met |  |  |
| Test 11 | Choice of escape route | Automated | `two-exit-choice` | met |  |  |
| Test 12a | Effect of bottlenecks: position of goal cells | No case yet |  |  | ENG-10 | A person is counted out at the door line. Once exits discharge onto exterior ground the distance to the goal can be varied. |
| Test 12b | Effect of bottlenecks: length of a bottleneck | Automated | `bottleneck-length` | met |  |  |
| Test 12c | Effect of bottlenecks: influence of congestion | Automated | `bottleneck-series` | met |  |  |
| Test 12d | Effect of bottlenecks: influence of bottleneck width on flow | Automated | `bottleneck-width` | met |  |  |
| Test 13 | Fundamental diagram on stairs | No case yet |  |  | VERT-03, VV-12 |  |
| Test 14 | Choice of route (between floors) | No case yet |  |  | VERT-01 |  |
| Test 15 | Movement of a large crowd of pedestrians around a corner | Automated | `crowd-corner` | not met |  |  |
| Test 16 | 1D fundamental diagram | No case yet |  |  | VV-11 | Single-file movement is compared with the published single-file experiments in VV-11. |

## ISO 20414:2020

| Test | What it checks | State | Case | Result of the case | Task | Note |
|---|---|---|---|---|---|---|
| all | Verification and validation protocol for building fire evacuation models | No case yet |  |  | VV-01 (owner: obtain the standard) | The text is not openly available and has not been read. Its component tests are covered through NIST TN 1822 above until each clause can be mapped from a purchased copy. No claim about ISO 20414 is made anywhere in the app. |

## Analytical (VV-04)

| Test | What it checks | State | Case | Result of the case | Task | Note |
|---|---|---|---|---|---|---|
| Single door | A crowd waiting at a door drains at its capacity | Automated | `door-drain` | met |  | Also at 0.8 m and 1.8 m in the unit tests. |
| Corridor | One person walks a corridor at their free speed | Automated | `corridor-speed` | met |  |  |
| Stair | Descent time of one person on a stair | No case yet |  |  | VERT-03 | Floor marked as stairs is within 2 % of its hand calculation (VALIDATION.md section 1); a stair as an object comes with VERT-02 and VERT-03. |
| Lift cycle | Round-trip time of a lift | No case yet |  |  | VERT-09 | No lifts yet. |
| Queue with a known service rate | A door fed faster and slower than it serves | Automated | `served-queue` | met |  |  |

## Validation against experiments and drills

The suites above are verification (does the code do what the model says). Validation against measured crowds is a
separate programme (tasks VV-10 to VV-17 of the plan) and is reported in `VALIDATION.md` as each part is completed.
