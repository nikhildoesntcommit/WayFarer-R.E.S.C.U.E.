/**
 * Runs the verification cases and writes what was measured to VALIDATION.md.
 * usage: npm run validate
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { APP, CSM, PRE_MOVEMENT, SIM } from '../src/constants';
import { cornerTurn, doorFlow, freeWalk, fundamentalDiagram, interiorDoorFlow, sensitivity } from '../src/engine/__tests__/cases';
import { componentSection, matrixDocument, runAllCases } from '../src/engine/vv/report';
import { measureRouting, routingCases } from '../src/engine/vv/routing';

const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');
const pct = (a: number, b: number) => `${(((a - b) / b) * 100).toFixed(1)}%`;
const L: string[] = [];
L.push(`# What was measured: ${APP.modelVersion}`, '');
L.push('This file is written by `npm run validate`, and continuous integration fails if it is out of date. Every number below was produced by running the simulator in this repository;');
L.push('nothing here is copied from a paper or estimated. The same cases are asserted in `src/engine/__tests__/validation.test.ts`.', '');
L.push('**What this is not.** These are checks of the model against itself, against hand calculations and against published');
L.push('reference values. The model has **not** been compared with a filmed evacuation of a real building, and no figure here');
L.push('is a claim about any real building. Several cases follow the idea of the RiMEA guideline test cases; that is not a claim of RiMEA conformance.', '');

const fw = freeWalk();
const st = freeWalk(1.33, 0.5);
L.push('## 1. Free walking speed', '');
L.push(`One person, ${f(fw.distanceM, 1)} m corridor, free speed 1.33 m/s: **${f(fw.seconds)} s** (hand calculation ${f(fw.expected)} s; RiMEA test 1 accepts 26 to 34 s for 40 m).`);
L.push(`Same corridor marked as stairs (speed factor 0.5): **${f(st.seconds)} s** (hand calculation ${f(st.expected)} s).`, '');

L.push('## 2. Flow through a door', '');
L.push('200 people in a 12 m room, one door. Steady flow between the 20th and the 180th person out.', '');
L.push('| Door width (m) | SFPE capacity (p/s) | Flow with the SFPE limit (p/s) | Flow the movement model gives on its own (p/s) | ...per metre of width (p/m/s) |', '|---|---|---|---|---|');
for (const w of [0.8, 1.0, 1.2, 1.8, 2.4]) {
  const c = doorFlow(w, true);
  const u = doorFlow(w, false);
  L.push(`| ${w.toFixed(1)} | ${f(c.sfpe)} | ${f(c.flow)} | ${f(u.flow)} | ${f(u.specific)} |`);
}
L.push('', 'Reading: with the limit on (the setting the app uses) a door passes exactly its handbook capacity when a crowd is waiting, and never more.');
L.push('Without the limit the model lets more people through than the handbook does. Laboratory bottleneck experiments also report more than the');
L.push('handbook figure (roughly 1.3 to 2.2 persons per metre per second depending on the study), so the app keeps the handbook limit as the cautious choice.', '');

L.push('## 3. Speed against density', '');
L.push('4 m wide corridor, 4 m long measuring area, sampled every 2 s. Weidmann (1993) is the curve the previous engine imposed directly; here speed is not imposed, it comes out of the spacing rule.', '');
L.push('| Density (p/m²) | Measured speed (m/s) | Weidmann speed (m/s) | Samples |', '|---|---|---|---|');
for (const p of fundamentalDiagram()) L.push(`| ${p.density.toFixed(1)} | ${f(p.speed)} | ${f(p.weidmann)} | ${p.samples} |`);
L.push('', 'Reading: the model is close to Weidmann at low density and differs at higher density. Published speed-density curves differ from one another by a similar amount, so this is recorded, not tuned away.', '');

L.push('## 4. Sensitivity to the time step and the grid', '');
const ref = sensitivity(SIM.dtS, SIM.defaultMetresPerCell);
L.push(`Reference: 200 people, two exits, step ${SIM.dtS} s, cell ${SIM.defaultMetresPerCell} m: last person out ${f(ref.lastS, 1)} s, mean time ${f(ref.meanS, 1)} s, split ${ref.loads.join(' / ')}.`, '');
L.push('| Time step (s) | Cell (m) | Last person out (s) | Change | Mean time (s) | Change | Split between the exits |', '|---|---|---|---|---|---|---|');
for (const [dt, cell] of [[0.05, 0.25], [0.1, 0.125], [0.1, 0.5], [0.1, 0.75]] as const) {
  const s = sensitivity(dt, cell);
  L.push(`| ${dt} | ${cell} | ${f(s.lastS, 1)} | ${pct(s.lastS, ref.lastS)} | ${f(s.meanS, 1)} | ${pct(s.meanS, ref.meanS)} | ${s.loads.join(' / ')} |`);
}
L.push('');

const id = interiorDoorFlow(0.9);
const ct = cornerTurn();
L.push('## 5. Walls, interior doors and corners', '');
L.push(`- 120 people in a room whose only way out is through a 0.9 m interior door into the next room: flow through the building ${f(id.flow)} p/s (SFPE capacity of that door ${f(id.sfpe)} p/s), ${id.out} out, ${id.remaining} left inside, ${id.wallCrossings} wall crossings.`);
L.push(`- 20 people round the corner of an L-shaped corridor 2 m wide: ${ct.out} out, ${ct.wallCrossings} wall crossings, last out at ${f(ct.lastS, 1)} s.`, '');

L.push('## 6. Cost of a trial', '');
L.push('Timings depend on the machine, so they are not in this file (which must come out the same wherever it is generated).');
L.push('They are recorded per device in `docs/bench/` by `npm run bench` and by Diagnostics -> Measure this device in the app.', '');

const vvRuns = runAllCases();
L.push('## 7. Component tests from the published verification suites', '');
L.push(...componentSection(vvRuns));

L.push('## 8. Routing: path length against the exact shortest path', '');
L.push('Twenty geometries whose shortest path can be worked out exactly by an independent method (a visibility graph over every');
L.push('wall corner). The routing solver runs on the real 0.25 m grid of each plan. "Version 4" is the first-order, four-neighbour');
L.push('solver the app used before; "now" is the second-order scheme on two stencils with exact diagonal steps past wall corners.');
L.push(`The reference path is that of a walker whose centre stays ${CSM.wallBodyRadiusM} m from every wall face (the clearance the movement`);
L.push('model itself keeps); the last column compares with a point that may touch the corners, which no person can do.', '');
L.push('| Case | Exact length (m) | Version 4 error | Error now | Error now against a point walker |', '|---|---|---|---|---|');
let worstNow = 0;
let worstV4 = 0;
for (const c of routingCases()) {
  const now = measureRouting(c, {}, CSM.wallBodyRadiusM);
  const v4 = measureRouting(c, { scheme: 'first' }, CSM.wallBodyRadiusM);
  const pt = measureRouting(c, {}, 0);
  worstNow = Math.max(worstNow, Math.abs(now.errorPct));
  worstV4 = Math.max(worstV4, Math.abs(v4.errorPct));
  const sg = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} %`;
  L.push(`| ${c.what} | ${f(now.exactM)} | ${sg(v4.errorPct)} | ${sg(now.errorPct)} | ${sg(pt.errorPct)} |`);
}
L.push('', `Largest error now: **${worstNow.toFixed(2)} %** (version 4: ${worstV4.toFixed(2)} %). The release gate is 1.5 %.`);
L.push('What is left is mostly the grid itself: a path can only bend at a cell centre, which may be up to a cell away from the true corner.', '');

L.push('## Model settings in force', '');
L.push(`- time gap T = ${CSM.timeGapS} s, body radius adult ${CSM.radius.adult} m, neighbour repulsion ${CSM.neighbourStrength} / ${CSM.neighbourRangeM} m, wall repulsion ${CSM.wallStrength} / ${CSM.wallRangeM} m`);
L.push(`- time step ${SIM.dtS} s, navigation cell ${SIM.defaultMetresPerCell} m`);
L.push(`- pre-movement: lognormal, median ${PRE_MOVEMENT.median} s, sigma ${PRE_MOVEMENT.sigma}, cut at the 99th percentile`);
L.push('');
writeFileSync('VALIDATION.md', L.join('\n'));
mkdirSync('docs/vv', { recursive: true });
writeFileSync('docs/vv/matrix.md', matrixDocument(vvRuns));
console.log(L.join('\n'));
