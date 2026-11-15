/**
 * The building engine's public surface. The engine itself lives in:
 *   simTypes.ts  the shared shapes
 *   context.ts   what is the same in every trial (grid, routing fields, capacities)
 *   sampling.ts  who is in the building in one trial
 *   run.ts       one evacuation, start to finish
 * This file only re-exports them, so that code written against the single V4 file keeps working.
 */
export type { AgentSample, AgentSampling, ClusterInfo, RunResult, SimContext, SimOptions, TraceFrame, TrialParams } from './simTypes';
export { buildSimContext, timeLimitFor } from './context';
export { sampleAgents } from './sampling';
export { simulateRun } from './run';
