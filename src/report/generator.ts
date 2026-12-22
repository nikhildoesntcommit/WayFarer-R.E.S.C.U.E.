import type { BuildingAnalysis } from '../analysis/analyse';
import { APP, MAP } from '../constants';
import type { Passage } from '../insights/useInsights';
import { WRITER } from '../insights/write';
import { planFileText } from '../model/load';
import type { Experiment } from '../results/experiments';
import type { Measures } from '../results/measures';
import type { Finding, MapScenario, Plan, SimulationResult } from '../types';
import { integrityOf } from './integrity';

export function describeScenario(s: MapScenario): string {
  const where = `${s.originLat.toFixed(2)}°N, ${s.originLon.toFixed(2)}°E`;
  switch (s.disasterKind) {
    case 'earthquake': return `Earthquake M${s.magnitude?.toFixed(1)} at ${where}`;
    case 'flood': return `Flood after ${Math.round(s.rainfallMm ?? 0)} mm of rain in 24 h, near ${where}`;
    case 'cyclone': return `Cyclone category ${s.category} making landfall near ${where}${s.headingDeg !== undefined ? `, moving ${Math.round(s.headingDeg)}°` : ''}, ${s.leadHours ?? MAP.cyclone.leadHoursDefault} h warning`;
  }
}

/** The figures a report states, as they are checksummed (REP-04): the same in the JSON copy and the PDF. */
export function reportSummary(result: SimulationResult): unknown {
  const summary = {
    runs: result.runs,
    p50: result.p50,
    p95: result.p95,
    mean: result.mean,
    stdDev: result.stdDev,
    ci95P50: [result.ci95P50Lower, result.ci95P50Upper],
    ci95P95: [result.ci95P95Lower, result.ci95P95Upper],
    evacuated: result.evacuated,
    casualties: result.casualties,
    remaining: result.remaining,
    totalPeople: result.totalPeople,
    exitLoads: result.exitLoads,
    exitUtilisation: result.exitUtilisation,
    exitQueueTimes: result.exitQueueTimes,
    unreachable: result.unreachable,
    conservationPass: result.conservationPass,
    mapStats: result.mapStats,
  };
  // the summary is checksummed as it will be read back (JSON drops undefined and turns non-finite numbers into null)
  return JSON.parse(JSON.stringify(summary)) as unknown;
}

/** Machine-readable copy: the inputs and the numbers, no raw per-person arrays, with its integrity record (REP-04). */
export function reportJSON(args: {
  plan: Plan | null; scenario: MapScenario | null; result: SimulationResult; seed: number; findings?: Finding[];
  analysis?: BuildingAnalysis | null; measures?: Measures | null; passages?: Passage[]; tried?: Experiment[]; dataTier?: string; now?: Date;
}): string {
  const { result, plan } = args;
  const stored = reportSummary(result);
  const planFile = plan ? planFileText(plan) : undefined;
  // `places` is how the app names things, not a measurement
  const measures = args.measures ? { ...args.measures, places: undefined } : undefined;
  return JSON.stringify(
    {
      app: APP.name,
      version: APP.version,
      engine: APP.modelVersion,
      generatedAt: (args.now ?? new Date()).toISOString(),
      plan,
      planFile,
      scenario: args.scenario,
      summary: stored,
      usualTimeS: result.p50,
      worstCaseS: result.p95,
      measures,
      changesTried: args.tried?.length ? args.tried : undefined,
      indicators: args.analysis?.indicators,
      insights: args.passages?.length ? { writtenBy: WRITER.modelId, passages: args.passages } : undefined,
      findings: args.findings,
      footer: { model: APP.modelVersion, seed: args.seed, runs: result.runs, dataTier: args.dataTier },
      integrity: plan && planFile ? integrityOf(planFile, plan, stored, result) : undefined,
    },
    null,
    2,
  );
}
