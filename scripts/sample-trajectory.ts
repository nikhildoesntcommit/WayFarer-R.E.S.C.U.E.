/**
 * RES-11: writes the trajectories of one trial of a small test room in the PedPy text form, exactly as the app's export
 * does, so that CI can read it with PedPy itself (scripts/pedpy/read_export.py).
 * usage: npx vite-node scripts/sample-trajectory.ts <out.txt>
 */
import { writeFileSync } from 'node:fs';
import { replayTrial } from '../src/engine/pipeline';
import { rectWalls, vvPlan } from '../src/engine/vv/build';
import { pedpyTrajectory } from '../src/results/tables';

const plan = vvPlan({
  walls: rectWalls(0, 0, 12, 8),
  doors: [{ id: 'a', wall: 'w-right', at: [12, 4], width: 1.0 }],
  areas: [{ id: 'room', label: 'Room', rect: [1, 1, 9, 7], people: 30 }],
});
const { trace } = replayTrial(plan, plan.masterSeed, 0);
const out = process.argv[2] ?? 'trajectories.txt';
writeFileSync(out, pedpyTrajectory(trace, { trial: 1, seed: plan.masterSeed, plan: plan.name }));
console.log(`${out}: ${trace.length} frames, ${trace[0]!.status.length} people`);
