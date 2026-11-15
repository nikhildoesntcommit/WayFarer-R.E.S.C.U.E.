import { makeRoomPlan } from '../src/engine/__tests__/helpers';
import { buildSimContext, sampleAgents, simulateRun } from '../src/engine/agents';
import { doorCapacity } from '../src/engine/doors';
import { SeededRandom } from '../src/utils/seeds';

const base = { noPreMovement: true, noGroups: true, noParamUncertainty: true };
for (const noDoorCap of [true, false]) {
  for (const w of [0.8, 1.0, 1.2, 1.8, 2.4]) {
    const plan = makeRoomPlan({ w: 12, h: 12, exits: [{ side: 'bottom', width: w }], clusters: [{ rect: [1, 1, 11, 9], people: 200 }] });
    const t0 = Date.now();
    const ctx = buildSimContext(plan);
    const t1 = Date.now();
    const res = simulateRun(ctx, sampleAgents(ctx, new SeededRandom(1), base), { ...base, noDoorCap });
    const ts = res.evacuationTimes.slice().sort((a, b) => a - b);
    // steady flow: persons 20..180
    const flow = ts.length >= 180 ? 160 / (ts[179]! - ts[19]!) : NaN;
    console.log(`cap=${!noDoorCap} w=${w} out=${ts.length} rem=${res.remaining} last=${res.lastCompletion.toFixed(1)}s flow=${flow.toFixed(2)}/s spec=${(flow / w).toFixed(2)}/m/s sfpe=${doorCapacity(w).toFixed(2)} peak=${res.peakDensity.toFixed(1)} viol=${res.wallViolations} setup=${t1 - t0}ms sim=${Date.now() - t1}ms`);
  }
}
