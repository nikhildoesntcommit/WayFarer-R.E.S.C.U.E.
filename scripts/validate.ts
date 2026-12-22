/**
 * Runs the verification cases and writes what was measured to VALIDATION.md.
 * usage: npm run validate
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { VV_CASES } from '../src/engine/vv/cases';
import { APP, CSM, PRE_MOVEMENT, RESPONSE_PRESETS, SIM } from '../src/constants';
import { cornerTurn, doorFlow, freeWalk, fundamentalDiagram, interiorDoorFlow, pacing } from '../src/engine/vv/measure';
import { convergenceLadders, runSetting, trialConvergence } from '../src/engine/vv/numerics';
import { componentSection, matrixDocument, runAllCases } from '../src/engine/vv/report';
import { measureRouting, routingCases } from '../src/engine/vv/routing';

const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');
/** VV-23: every figure the record states is also collected here and checked against docs/vv/locks.json by `npm run validate:check`. */
const FIG: Record<string, number> = {};
const fig = (key: string, v: number): number => { FIG[key] = v; return v; };
const L: string[] = [];
L.push(`# What was measured: ${APP.modelVersion}`, '');
L.push('This file is written by `npm run validate`, and continuous integration fails if it is out of date. Every number below was produced by running the simulator in this repository;');
L.push('nothing here is copied from a paper or estimated. `npm run validate` runs every case again and writes this file; `npm run check` fails if a figure has moved.', '');
L.push('**What this is not.** These are checks of the model against itself, against hand calculations and against published');
L.push('reference values. The model has **not** been compared with a filmed evacuation of a real building, and no figure here');
L.push('is a claim about any real building. Several cases follow the idea of the RiMEA guideline test cases; that is not a claim of RiMEA conformance.', '');

const fw = freeWalk();
const st = freeWalk(1.33, 0.5);
fig('walk.level.s', fw.seconds);
fig('walk.stairs.s', st.seconds);
L.push('## 1. Free walking speed', '');
L.push(`One person, ${f(fw.distanceM, 1)} m corridor, free speed 1.33 m/s: **${f(fw.seconds)} s** (hand calculation ${f(fw.expected)} s; RiMEA test 1 accepts 26 to 34 s for 40 m).`);
L.push(`Same corridor marked as stairs (speed factor 0.5): **${f(st.seconds)} s** (hand calculation ${f(st.expected)} s).`, '');

L.push('## 2. Flow through a door', '');
L.push('200 people in a 12 m room, one door. Steady flow between the 20th and the 180th person out.', '');
L.push('| Door width (m) | SFPE capacity (p/s) | Flow with the SFPE limit (p/s) | Flow the movement model gives on its own (p/s) | ...per metre of width (p/m/s) |', '|---|---|---|---|---|');
for (const w of [0.8, 1.0, 1.2, 1.8, 2.4]) {
  const c = doorFlow(w, true);
  const u = doorFlow(w, false);
  fig(`door.${w}.capped`, c.flow);
  fig(`door.${w}.uncapped`, u.flow);
  L.push(`| ${w.toFixed(1)} | ${f(c.sfpe)} | ${f(c.flow)} | ${f(u.flow)} | ${f(u.specific)} |`);
}
L.push('', 'Reading: with the limit on (the setting the app uses) a door passes exactly its handbook capacity when a crowd is waiting, and never more.');
L.push('Without the limit the model lets more people through than the handbook does. Laboratory bottleneck experiments also report more than the');
L.push('handbook figure (roughly 1.3 to 2.2 persons per metre per second depending on the study), so the app keeps the handbook limit as the cautious choice.', '');

L.push('## 3. Speed against density', '');
L.push('4 m wide corridor, 4 m long measuring area, sampled every 2 s. Weidmann (1993) is the curve the previous engine imposed directly; here speed is not imposed, it comes out of the spacing rule.', '');
L.push('| Density (p/m²) | Measured speed (m/s) | Weidmann speed (m/s) | Samples |', '|---|---|---|---|');
for (const p of fundamentalDiagram()) {
  fig(`fd.${p.density.toFixed(1)}.speed`, p.speed);
  L.push(`| ${p.density.toFixed(1)} | ${f(p.speed)} | ${f(p.weidmann)} | ${p.samples} |`);
}
L.push('', 'Reading: the model is close to Weidmann at low density and differs at higher density. Published speed-density curves differ from one another by a similar amount, so this is recorded, not tuned away.', '');

{
  const c = pacing('classroom');
  const h = pacing('hall');
  fig('pacing.classroom', c.turnsPer10s);
  fig('pacing.hall', h.turnsPer10s);
  L.push('### Pacing to and fro', '');
  L.push(`How often a person turns right round while walking or queueing: **${f(c.turnsPer10s)}** times in 10 s in a classroom of ${c.people} with one door, **${f(h.turnsPer10s)}** in a hall of ${h.people}.`);
  L.push('The model pushes people apart, and with that push applied in every direction a queue paced to and fro (3.6 and 1.2 times in 10 s). Somebody walking the same way now only steers a person to one side of their route,');
  L.push('the correction published for this model by Xu, Chraibi, Tordeux and Zhang (2019, section 3.2). People do still step back for somebody coming the other way, and where there is no room for two.', '');
}

L.push('## 4. Numerical convergence: time step, grid, trials and seeds (VV-03)', '');
{
  const SEEDS = 16;
  const { step, grid } = convergenceLadders(SEEDS);
  const pc = (c: { rel: number; halfRel: number }): string => `${(c.rel * 100).toFixed(1)} % ± ${(c.halfRel * 100).toFixed(1)} %`;
  const ord = (o: number | null): string => (o === null ? 'within noise' : o.toFixed(2));
  L.push(`200 people, two exits (1.2 m and 0.9 m), no reaction time. Every setting is run on the same ${SEEDS} seeds and averaged, so`);
  L.push('a difference between settings is the discretisation error, with its 95 % interval, not the trial-to-trial chaos of one crowd.', '');
  for (const [name, lad] of [['step', step], ['grid', grid]] as const) {
    lad.values.forEach((v, k) => { fig(`${name}.${v}.mean`, lad.mean[k]!); fig(`${name}.${v}.last`, lad.last[k]!); });
    L.push(`| ${lad.what} | Mean time out (s) | Last person out (s) |`, '|---|---|---|');
    lad.values.forEach((v, k) => L.push(`| ${v} | ${f(lad.mean[k]!, 1)} | ${f(lad.last[k]!, 1)} |`));
    L.push('', `Default against the finest: mean time ${pc(lad.defaultVsFinest.mean)}, last person out ${pc(lad.defaultVsFinest.last)}. Observed order of convergence: mean ${ord(lad.order.mean)}, last out ${ord(lad.order.last)}.`, '');
  }
  const four = runSetting(0.4, SIM.defaultMetresPerCell, SEEDS), avg = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
  const long = { mean: avg(four.mean), last: avg(four.last) };
  fig('step.0.4.mean', long.mean); fig('step.0.4.last', long.last);
  L.push(`Reading: at the default step (${SIM.dtS} s) and the default cell (${SIM.defaultMetresPerCell} m) the answer has converged: halving either changes it by less than the plan's 3 % tolerance. So does a step twice as long. At 0.4 s, four times the default, the last person is out after ${f(long.last, 1)} s instead of ${f(step.last[1]!, 1)} s, so the error grows with the step as it should.`, '');
  const tc = trialConvergence();
  L.push('Trials: the same room as the app runs it (reaction times and the per-trial uncertainty on): the 95th percentile of the time the last person leaves, and its 95 % interval, from the same seed with more trials.', '');
  L.push('| Trials | 95th percentile (s) | Half-width of its interval (s) |', '|---|---|---|');
  tc.trials.forEach((n, k) => L.push(`| ${n} | ${f(tc.p95[k]!, 1)} | ${f(tc.halfWidth[k]!, 2)} |`));
  fig('trials.slope', tc.slope);
  tc.trials.forEach((n, k) => fig(`trials.${n}.p95`, tc.p95[k]!));
  L.push('', `The half-width falls as trials^${f(tc.slope, 2)} (theory: trials^-0.5).`, '');
  const overlap = tc.seeds.every((a) => tc.seeds.every((b) => a.lo <= b.hi && b.lo <= a.hi));
  L.push(`Seeds: 200 trials each from five master seeds give ${tc.seeds.map((s) => f(s.p95, 1)).join(', ')} s; ${overlap ? 'every interval overlaps every other' : 'NOT every interval overlaps every other'}.`);
  L.push('Determinism across browser engines is checked separately: the golden results are identical in Chromium, Firefox, WebKit and Node (ENG-16).', '');
}

const id = interiorDoorFlow(0.9);
const ct = cornerTurn();
L.push('## 5. Walls, interior doors and corners', '');
L.push(`- 120 people in a room whose only way out is through a 0.9 m interior door into the next room: flow through the building ${f(id.flow)} p/s (SFPE capacity of that door ${f(id.sfpe)} p/s), ${id.out} out, ${id.remaining} left inside, ${id.wallCrossings} wall crossings.`);
L.push(`- 20 people round the corner of an L-shaped corridor 2 m wide: ${ct.out} out, ${ct.wallCrossings} wall crossings, last out at ${f(ct.lastS, 1)} s.`, '');

L.push('## 6. Cost of a trial', '');
L.push('Timings depend on the machine, so they are not in this file (which must come out the same wherever it is generated).');
L.push('They are recorded per device in `docs/bench/` by `npm run bench` and by Diagnostics -> Measure this device in the app.', '');

const vvRuns = runAllCases();
for (const r of vvRuns) {
  fig(`case.${r.id}.pass`, r.outcome.pass ? 1 : 0);
  for (const [k, v] of Object.entries(r.outcome.values)) fig(`case.${r.id}.${k}`, v);
}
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
  fig(`routing.${c.id}.errorPct`, now.errorPct);
  worstV4 = Math.max(worstV4, Math.abs(v4.errorPct));
  const sg = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} %`;
  L.push(`| ${c.what} | ${f(now.exactM)} | ${sg(v4.errorPct)} | ${sg(now.errorPct)} | ${sg(pt.errorPct)} |`);
}
L.push('', `Largest error now: **${worstNow.toFixed(2)} %** (version 4: ${worstV4.toFixed(2)} %). The release gate is 1.5 %.`);
L.push('What is left is mostly the grid itself: a path can only bend at a cell centre, which may be up to a cell away from the true corner.', '');

L.push('## Model settings in force', '');
L.push(`- time gap T = ${CSM.timeGapS} s, body radius adult ${CSM.radius.adult} m, neighbour repulsion ${CSM.neighbourStrength} / ${CSM.neighbourRangeM} m, wall repulsion ${CSM.wallStrength} / ${CSM.wallRangeM} m`);
L.push(`- time step ${SIM.dtS} s, navigation cell ${SIM.defaultMetresPerCell} m`);
L.push(`- reaction: one lognormal delay for each room (typical: median ${PRE_MOVEMENT.roomBaseS} s + ${PRE_MOVEMENT.roomPerMetreS} s for each metre of the side of a square of its floor area, sigma ${RESPONSE_PRESETS.typical.sigma}), plus a personal delay; each cut at the 99th percentile`);
L.push('');
writeFileSync('VALIDATION.md', L.join('\n'));
mkdirSync('docs/vv', { recursive: true });
writeFileSync('docs/vv/matrix.md', matrixDocument(vvRuns));
mkdirSync('test-results', { recursive: true });
writeFileSync('test-results/vv-figures.json', `${JSON.stringify(FIG, null, 1)}\n`);
// what Help ("What was measured") and the report's validation section show: the same record, in brief
const summary = {
  note: 'Written by npm run validate (scripts/validate.ts) from the same run as VALIDATION.md. Do not edit by hand.',
  figures: Object.keys(FIG).length,
  routing: { cases: routingCases().length, worstErrorPct: Math.round(worstNow * 100) / 100, gatePct: 1.5 },
  cases: VV_CASES.map((c) => {
    const o = vvRuns.find((r) => r.id === c.id)!.outcome;
    return { id: c.id, title: c.title, kind: c.kind, met: o.pass, expected: o.expected, measured: o.measured, ...(c.knownDeviation ? { knownDeviation: c.knownDeviation } : {}) };
  }),
};
writeFileSync('src/engine/vv/summary.json', `${JSON.stringify(summary, null, 1)}\n`);
console.log(L.join('\n'));
