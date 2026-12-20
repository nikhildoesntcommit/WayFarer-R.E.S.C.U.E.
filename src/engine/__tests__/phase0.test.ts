import { describe, expect, it } from 'vitest';
import { SIM } from '../../constants';
import { analyseBuilding } from '../../analysis/analyse';
import { notesFor, noteText } from '../../insights/notes';
import { measuresOf } from '../../results/measures';
import { generateFindings } from '../../ai/findings';
import type { Hazard, Plan } from '../../types';
import { SeededRandom } from '../../utils/seeds';
import { buildSimContext, sampleAgents, simulateRun } from '../agents';
import { replayTrial, runMonteCarloSync, runTrial } from '../pipeline';
import { PLAIN } from './cases';
import { makeRoomPlan } from './helpers';

const zone = (x0: number, y0: number, x1: number, y1: number, extra: Partial<Hazard>): Hazard => ({
  id: 'z', kind: 'no_go_zone', activeAtSeconds: 0, polygonWorld: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], ...extra,
});
const run = (plan: Plan, opts = PLAIN) => {
  const ctx = buildSimContext(plan);
  return { ctx, res: simulateRun(ctx, sampleAgents(ctx, new SeededRandom(5), opts), opts) };
};

describe('ENG-01 the preview covers the whole run', () => {
  it('a run far longer than the frame budget still has a first frame, a last frame and no more than the budget', () => {
    // one narrow door and a slow response: several times the 400 s the V4 preview could hold
    const plan = { ...makeRoomPlan({ w: 14, h: 12, exits: [{ side: 'bottom', width: 0.8 }], clusters: [{ rect: [1, 2, 13, 11], people: 420 }] }), response: 'slow' as const };
    const ctx = buildSimContext(plan);
    const res = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(2)), { trace: true });
    const tr = res.trace!;
    expect(res.lastCompletion).toBeGreaterThan(SIM.maxTraceFrames * SIM.traceIntervalS * 1.2);
    expect(tr.length).toBeLessThanOrEqual(SIM.maxTraceFrames + 1);
    expect(tr[0]!.t).toBe(0);
    expect(tr[tr.length - 1]!.t).toBeGreaterThanOrEqual(res.lastCompletion - 0.2);
    // frames stay in order and evenly spread (no half of the run missing)
    for (let k = 1; k < tr.length; k++) expect(tr[k]!.t).toBeGreaterThan(tr[k - 1]!.t - 1e-9);
    expect(tr[Math.floor(tr.length / 2)]!.t).toBeGreaterThan(res.lastCompletion * 0.3);
    expect(tr[tr.length - 1]!.status.every((s) => s === 3)).toBe(true);
  });

  it('any trial can be replayed from its seed and matches the trial that was counted', () => {
    const plan = makeRoomPlan({ w: 12, h: 8, exits: [{ side: 'bottom', width: 1 }, { side: 'top', width: 1 }], clusters: [{ rect: [2, 2, 10, 6], people: 40 }] });
    const ctx = buildSimContext(plan);
    const counted = runTrial(ctx, 9, 7);
    const again = replayTrial(plan, 9, 7);
    expect(again.run.lastCompletion).toBe(counted.lastCompletion);
    expect(again.run.evacuationTimes).toEqual(counted.evacuationTimes);
    expect(again.trace.length).toBeGreaterThan(10);
  });
});

describe('ENG-02 the time limit is chosen per plan, and running out of time is not the same as being trapped', () => {
  const big = () => ({ ...makeRoomPlan({ w: 30, h: 30, exits: [{ side: 'bottom', width: 0.8 }], clusters: [{ rect: [1, 2, 29, 29], people: 1500 }] }) });
  it('a crowd that needs more than 20 minutes is given the time: V4 would have reported hundreds "still inside"', () => {
    const ctx = buildSimContext(big());
    expect(ctx.timeLimitS).toBeGreaterThan(1500 / 0.65); // more than the doors alone need
    expect(ctx.timeLimitS).toBeLessThanOrEqual(SIM.maxTimeCapS);
    expect(buildSimContext(makeRoomPlan({ w: 10, h: 8, exits: [{ side: 'bottom', width: 1 }], clusters: [{ rect: [2, 2, 8, 6], people: 20 }] })).timeLimitS).toBe(SIM.maxTimeS);
  });
  it('a limit set on the plan is obeyed, and people still walking at the limit are "not finished", not "trapped"', () => {
    const { res } = run({ ...big(), maxTimeS: 120 });
    expect(res.notFinished).toBeGreaterThan(1000);
    expect(res.trapped).toBe(0);
    expect(res.notFinished + res.trapped).toBe(res.remaining);
    expect(Math.max(...res.evacuationTimes)).toBeLessThanOrEqual(120 + 1e-6);
  });
  it('people with no way out are "trapped", and the aggregate keeps the two apart', () => {
    const plan = makeRoomPlan({
      w: 10, h: 10, exits: [{ side: 'bottom', width: 0.9 }], clusters: [{ rect: [2, 5, 8, 8], people: 40 }],
      hazards: [{ id: 'b', kind: 'blocked_exit', doorId: 'exit-A', activeAtSeconds: 20 }],
    });
    const { res } = run(plan);
    expect(res.trapped).toBeGreaterThan(0);
    expect(res.notFinished).toBe(0);
    const agg = runMonteCarloSync(plan, 6, 3, undefined, PLAIN).result;
    expect(agg.trapped! + agg.notFinished!).toBe(agg.remaining);
    expect(agg.trapped).toBeGreaterThan(0);
    expect(agg.timeLimitS).toBe(SIM.maxTimeS);
    expect(agg.conservationPass).toBe(true);
  });
});

describe('ENG-11 zone hazards: closed, slow, lethal after exposure', () => {
  // a 20 x 8 m hall, exit on the right wall; people start on the left; the zone lies across the middle
  const hall = (hazards: Hazard[], people: [number, number, number, number] = [1, 1, 5, 7]) =>
    makeRoomPlan({ w: 20, h: 8, exits: [{ side: 'right', width: 1.6 }], clusters: [{ rect: people, people: 30 }], hazards });

  it('a closed zone that leaves a gap: everyone walks round it and nobody is lost', () => {
    const open = run(hall([])).res;
    const closed = run(hall([zone(9, 0, 11, 5.5, { effect: 'closed' })])).res;
    expect(closed.casualties).toBe(0);
    expect(closed.remaining).toBe(0);
    expect(closed.lastCompletion).toBeGreaterThan(open.lastCompletion + 0.5); // the detour and the narrower passage cost time
  });
  it('people standing inside a zone when it closes walk out of it instead of dying or freezing', () => {
    // the zone closes at 3 s over the very floor the people stand on (they have not started walking: 41 s typical response)
    const later = run(hall([zone(8, 0.2, 12, 7.8, { effect: 'closed', activeAtSeconds: 3 })], [8.5, 1, 11.5, 7]), {}).res;
    expect(later.casualties).toBe(0);
    expect(later.remaining).toBe(0);
    expect(later.evacuationTimes.length).toBe(30);
    // ...and the same when it is closed from the very start
    const fromStart = run(hall([zone(8, 0.2, 12, 7.8, { effect: 'closed', activeAtSeconds: 0 })], [8.5, 1, 11.5, 7])).res;
    expect(fromStart.casualties).toBe(0);
    expect(fromStart.evacuationTimes.length).toBe(30);
  });
  it('a closed zone right across the only route traps the people behind it (trapped, not dead)', () => {
    const { res } = run(hall([zone(9, -1, 11, 9, { effect: 'closed' })]));
    expect(res.casualties).toBe(0);
    expect(res.trapped).toBe(30);
  });
  it('a slow zone costs time and nobody', () => {
    const open = run(hall([])).res;
    const slow = run(hall([zone(6, -1, 16, 9, { effect: 'slow', speedFactor: 0.4 })])).res;
    expect(slow.casualties).toBe(0);
    expect(slow.remaining).toBe(0);
    expect(slow.lastCompletion).toBeGreaterThan(open.lastCompletion + 8);
  });
  it('a zone that kills after 30 s spares people who leave at once and takes people who wait', () => {
    const lethal = [zone(0.2, 0.2, 7, 7.8, { effect: 'lethal', lethalAfterS: 30 })];
    const prompt = run(hall(lethal)).res; // no pre-movement delay: everyone is out of the zone within seconds
    expect(prompt.casualties).toBe(0);
    expect(prompt.evacuationTimes.length).toBe(30);
    // an alarm that only sounds after 60 s: but nobody stands and waits in a place that is killing them (they start after the cue delay)
    const late = run({ ...hall(lethal), alarmTimeSeconds: 60 }, {}).res;
    expect(late.casualties).toBeLessThan(30);
    expect(late.casualties + late.evacuationTimes.length + late.remaining).toBe(30);
  });
  it('a zone with no effect set behaves as it did before V5 (lethal at once), so old plans keep their results', () => {
    const { res } = run(hall([zone(0.2, 0.2, 7, 7.8, { activeAtSeconds: 1 })]));
    expect(res.casualties).toBe(30);
  });
});

describe('ANL-05 no internal identifier ever reaches a sentence', () => {
  it('summary and findings name exits "Exit A", whatever the door is called inside', () => {
    let plan = makeRoomPlan({ w: 16, h: 10, exits: [{ side: 'bottom', width: 0.8, at: 3 }, { side: 'top', width: 2.4, at: 13 }], clusters: [{ rect: [1, 1, 8, 9], people: 300 }] });
    // the identifiers the editor really generates look like this
    plan = { ...plan, doors: plan.doors.map((d, i) => ({ ...d, id: `door-x7f3a${i}` })), clusters: plan.clusters.map((c) => ({ ...c, id: 'area-9k2m4q', label: 'Hall' })) };
    const result = runMonteCarloSync(plan, 12, 4).result;
    const findings = generateFindings(result, plan, null);
    const notes = notesFor(plan, result, measuresOf(plan, result, analyseBuilding(plan, result)));
    const text = [...notes.map(noteText), ...findings.flatMap((f) => [f.message, f.recommendation])].join('\n');
    expect(text).not.toMatch(/\b(door|exit|area|hotspot|wall|haz|slow|plan|zone)-[a-z0-9]{4,}/i);
    expect(text).toMatch(/Exit [AB]/);
  });
});
