/**
 * VV-01. Every test of the published verification suites, mapped to an automated case in this repository or marked with
 * the reason it has none yet. docs/vv/matrix.md is written from this list by `npm run validate`, which
 * stops if a case named here does not exist, so the document cannot claim a test that is not run.
 *
 * Sources read for this list (texts retrieved 16 November 2026):
 *  - NIST Technical Note 1822 (Ronchi, Kuligowski, Reneke, Peacock, Nilsson, 2013), section 3.1: 17 verification tests.
 *  - IMO MSC.1/Circ.1533 (2016), annex 3: 12 tests.
 *  - RiMEA guideline, version 4.1.2 of 17 April 2026, annex: tests 1 to 16.
 *  - ISO 20414:2020 could NOT be read (it is sold, not published openly). Its scope statement says it tests the same
 *    components; its individual tests are mapped through NIST TN 1822, which it grew out of, until a copy is obtained.
 *
 * The last group is not a published suite: it is the development plan's own list of analytical cases (VV-04), each to be
 * within 2 % of a hand calculation.
 */
export type VvStatus = 'automated' | 'interim' | 'planned' | 'not-applicable';

export interface VvRow {
  suite: 'NIST TN 1822' | 'IMO MSC.1/Circ.1533' | 'RiMEA 4.1.2' | 'ISO 20414:2020' | 'Analytical (VV-04)';
  test: string;
  title: string;
  status: VvStatus;
  /** id of the case in vv/cases.ts (automated, interim) */
  case?: string;
  /** the plan task that will supply or complete it (interim, planned) */
  task?: string;
  note?: string;
}

const N = 'NIST TN 1822' as const;
const I = 'IMO MSC.1/Circ.1533' as const;
const R = 'RiMEA 4.1.2' as const;

export const VV_MATRIX: VvRow[] = [
  // ---- NIST Technical Note 1822 ----
  { suite: N, test: 'Verif.1.1', title: 'Pre-evacuation time distributions', status: 'automated', case: 'premovement-distribution', note: 'Every distribution the app offers (three response settings). Start at the assigned time: premovement-assigned.' },
  { suite: N, test: 'Verif.2.1', title: 'Speed in a corridor', status: 'automated', case: 'corridor-speed', note: 'At 0 and 45 degrees and on three grid sizes, as the test asks of grid-based models.' },
  { suite: N, test: 'Verif.2.2', title: 'Speed on stairs', status: 'planned', task: 'VERT-03', note: 'The app has no stairs as objects yet, only floor marked as slow. That zone is checked in VALIDATION.md section 1; it is not this test.' },
  { suite: N, test: 'Verif.2.3', title: 'Movement around a corner', status: 'automated', case: 'corner' },
  { suite: N, test: 'Verif.2.4', title: 'Assigned occupant demographics', status: 'automated', case: 'demographics' },
  { suite: N, test: 'Verif.2.5', title: 'Reduced visibility against walking speed', status: 'planned', task: 'FIRE-07', note: 'Walking speed in smoke follows Purser (2003) from the optical density of the smoke layer; it is unit-tested, but the published corridor has not been set up.' },
  { suite: N, test: 'Verif.2.6', title: 'Occupant incapacitation', status: 'planned', task: 'FIRE-06', note: 'People take up a fractional effective dose of carbon monoxide and heat; it is unit-tested, but the published case has not been set up.' },
  { suite: N, test: 'Verif.2.7', title: 'Elevator usage', status: 'planned', task: 'VERT-09', note: 'No lifts yet. The limitation is stated in Help.' },
  { suite: N, test: 'Verif.2.8', title: 'Horizontal counter-flows (rooms)', status: 'planned', task: 'ENG-20', note: 'Everyone walks to an exit today; two crowds exchanging rooms cannot be set up.' },
  { suite: N, test: 'Verif.2.9', title: 'Group behaviours', status: 'planned', task: 'OCC-07', note: 'Companions share a speed, a start time and an exit but are not held together; the test needs cohesive groups.' },
  { suite: N, test: 'Verif.2.10', title: 'People with movement disabilities', status: 'planned', task: 'ENG-07, VERT-05', note: 'Needs a body that blocks a ramp it half fills, and ramps.' },
  { suite: N, test: 'Verif.3.1', title: 'Exit route allocation', status: 'automated', case: 'exit-allocation' },
  { suite: N, test: 'Verif.3.2', title: 'Social influence', status: 'planned', task: 'OCC-05', note: 'People tell those beside them about a blocked exit or a fire, and somebody held up by a crowd going the other way turns and goes with it. There is no term for simply following others: the experiments disagree on whether people follow a crowd or avoid it.' },
  { suite: N, test: 'Verif.3.3', title: 'Affiliation', status: 'automated', case: 'affiliation' },
  { suite: N, test: 'Verif.4.1', title: 'Dynamic availability of exits', status: 'automated', case: 'dynamic-exit' },
  { suite: N, test: 'Verif.5.1', title: 'Congestion (room, corridor, stair)', status: 'planned', task: 'VERT-02, VERT-04', note: 'Needs a stair with its own flow characteristics.' },
  { suite: N, test: 'Verif.5.2', title: 'Maximum flow rates', status: 'automated', case: 'exit-flow-limit' },

  // ---- IMO MSC.1/Circ.1533, annex 3 ----
  { suite: I, test: 'Test 1', title: 'Maintaining set walking speed in corridor', status: 'automated', case: 'corridor-speed' },
  { suite: I, test: 'Test 2', title: 'Maintaining set walking speed up staircase', status: 'planned', task: 'VERT-03' },
  { suite: I, test: 'Test 3', title: 'Maintaining set walking speed down staircase', status: 'planned', task: 'VERT-03' },
  { suite: I, test: 'Test 4', title: 'Exit flow rate', status: 'automated', case: 'exit-flow-limit' },
  { suite: I, test: 'Test 5', title: 'Response duration', status: 'automated', case: 'premovement-assigned' },
  { suite: I, test: 'Test 6', title: 'Rounding corners', status: 'automated', case: 'corner' },
  { suite: I, test: 'Test 7', title: 'Assignment of population demographics parameters', status: 'automated', case: 'demographics', note: 'Checked against the app\'s own stated distributions, not the ship-passenger table of the IMO guidelines.' },
  { suite: I, test: 'Test 8', title: 'Counterflow: two rooms connected via a corridor', status: 'planned', task: 'ENG-20' },
  { suite: I, test: 'Test 9', title: 'Exit flow: crowd dissipation from a large public room', status: 'automated', case: 'large-room-doors' },
  { suite: I, test: 'Test 10', title: 'Exit route allocation', status: 'automated', case: 'exit-allocation' },
  { suite: I, test: 'Test 11', title: 'Staircase', status: 'planned', task: 'VERT-02, VERT-04' },
  { suite: I, test: 'Test 12', title: 'Flow density relation', status: 'automated', case: 'flow-density' },

  // ---- RiMEA 4.1.2 ----
  { suite: R, test: 'Test 1', title: 'Maintaining the specified walking speed in a corridor', status: 'automated', case: 'corridor-speed', note: 'The 26 to 34 s window for 1.33 m/s is asserted in VALIDATION.md section 1.' },
  { suite: R, test: 'Test 2', title: 'Maintaining the specified walking speed up stairs', status: 'planned', task: 'VERT-03' },
  { suite: R, test: 'Test 3', title: 'Maintaining the specified walking speed down stairs', status: 'planned', task: 'VERT-03' },
  { suite: R, test: 'Test 4', title: 'Measurement of the fundamental diagram', status: 'interim', case: 'flow-density', task: 'VV-11', note: 'Measured in a 4 m corridor up to 3.5 persons/m², not in the 1000 m by 10 m corridor with periodic filling up to 6 persons/m² that the test describes. The comparison with experiments (VV-11) replaces it.' },
  { suite: R, test: 'Test 5', title: 'Premovement time', status: 'automated', case: 'premovement-assigned' },
  { suite: R, test: 'Test 6', title: 'Movement around a corner', status: 'automated', case: 'corner' },
  { suite: R, test: 'Test 7', title: 'Allocation of demographic parameters', status: 'automated', case: 'demographics', note: 'Against the app\'s own stated distributions.' },
  { suite: R, test: 'Test 8', title: 'Parameter study (three-storey building)', status: 'planned', task: 'VERT-01, UQ-03', note: 'Needs several storeys. The sensitivity analysis of UQ-03 supplies the parameter study.' },
  { suite: R, test: 'Test 9', title: 'Crowd of people leaving a large public space', status: 'automated', case: 'large-room-doors' },
  { suite: R, test: 'Test 10', title: 'Allocation of escape routes', status: 'automated', case: 'exit-allocation' },
  { suite: R, test: 'Test 11', title: 'Choice of escape route', status: 'automated', case: 'two-exit-choice' },
  { suite: R, test: 'Test 12a', title: 'Effect of bottlenecks: position of goal cells', status: 'planned', task: 'ENG-10', note: 'A person is counted out at the door line. Once exits discharge onto exterior ground the distance to the goal can be varied.' },
  { suite: R, test: 'Test 12b', title: 'Effect of bottlenecks: length of a bottleneck', status: 'automated', case: 'bottleneck-length' },
  { suite: R, test: 'Test 12c', title: 'Effect of bottlenecks: influence of congestion', status: 'automated', case: 'bottleneck-series' },
  { suite: R, test: 'Test 12d', title: 'Effect of bottlenecks: influence of bottleneck width on flow', status: 'automated', case: 'bottleneck-width' },
  { suite: R, test: 'Test 13', title: 'Fundamental diagram on stairs', status: 'planned', task: 'VERT-03, VV-12' },
  { suite: R, test: 'Test 14', title: 'Choice of route (between floors)', status: 'planned', task: 'VERT-01' },
  { suite: R, test: 'Test 15', title: 'Movement of a large crowd of pedestrians around a corner', status: 'automated', case: 'crowd-corner' },
  { suite: R, test: 'Test 16', title: '1D fundamental diagram', status: 'planned', task: 'VV-11', note: 'Single-file movement is compared with the published single-file experiments in VV-11.' },

  // ---- ISO 20414:2020 ----
  { suite: 'ISO 20414:2020', test: 'all', title: 'Verification and validation protocol for building fire evacuation models', status: 'planned', task: 'VV-01 (owner: obtain the standard)', note: 'The text is not openly available and has not been read. Its component tests are covered through NIST TN 1822 above until each clause can be mapped from a purchased copy. No claim about ISO 20414 is made anywhere in the app.' },
  // ---- the plan's own analytical cases (VV-04): each within 2 % of a hand calculation ----
  { suite: 'Analytical (VV-04)', test: 'Single door', title: 'A crowd waiting at a door drains at its capacity', status: 'automated', case: 'door-drain', note: 'Also at 0.8 m and 1.8 m in the unit tests.' },
  { suite: 'Analytical (VV-04)', test: 'Corridor', title: 'One person walks a corridor at their free speed', status: 'automated', case: 'corridor-speed' },
  { suite: 'Analytical (VV-04)', test: 'Stair', title: 'Descent time of one person on a stair', status: 'planned', task: 'VERT-03', note: 'Floor marked as stairs is within 2 % of its hand calculation (VALIDATION.md section 1); a stair as an object comes with VERT-02 and VERT-03.' },
  { suite: 'Analytical (VV-04)', test: 'Lift cycle', title: 'Round-trip time of a lift', status: 'planned', task: 'VERT-09', note: 'No lifts yet.' },
  { suite: 'Analytical (VV-04)', test: 'Queue with a known service rate', title: 'A door fed faster and slower than it serves', status: 'automated', case: 'served-queue' },
];
