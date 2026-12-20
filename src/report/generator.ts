import { fmtRange } from '../utils/stats';
import { peopleSources } from '../utils/sources';
import { exitLabels } from '../ai/rules';
import { overallStatus, type Status } from '../ai/findings';
import { fmtDuration } from '../ai/templates';
import { APP, MAP } from '../constants';
import type { BuildingAnalysis, Indicator } from '../analysis/analyse';
import type { Finding, MapScenario, Plan, SimulationResult } from '../types';
import { planFileText } from '../model/load';
import { integrityOf } from './integrity';
import type { InsightReport } from '../insights/useInsights';
import { WRITER } from '../insights/write';

export interface ReportRow {
  label: string;
  value: string;
}

export interface ReportModel {
  title: string;
  subtitle: string;
  /** regional results only: buildings carry indicators instead of one word (ANL-08) */
  status: Status;
  indicators: Indicator[];
  rows: ReportRow[];
  exits: { name: string; share: string; load: string; queue: string }[];
  findings: { n: number; severity: Finding['severity']; category: string; message: string; recommendation: string }[];
  footer: { model: string; seed: number; runs: number; generated: string; dataTier?: string; version: string };
}

const f0 = (n: number) => (Number.isFinite(n) ? n.toFixed(0) : '—');

function describeScenario(s: MapScenario): string {
  const where = `${s.originLat.toFixed(2)}°N, ${s.originLon.toFixed(2)}°E`;
  switch (s.disasterKind) {
    case 'earthquake': return `Earthquake M${s.magnitude?.toFixed(1)} at ${where}`;
    case 'flood': return `Flood after ${Math.round(s.rainfallMm ?? 0)} mm of rain in 24 h, near ${where}`;
    case 'cyclone': return `Cyclone category ${s.category} making landfall near ${where}${s.headingDeg !== undefined ? `, moving ${Math.round(s.headingDeg)}°` : ''}, ${s.leadHours ?? MAP.cyclone.leadHoursDefault} h warning`;
  }
}

export function buildReport(args: {
  plan: Plan | null;
  scenario: MapScenario | null;
  result: SimulationResult;
  findings: Finding[];
  seed: number;
  dataTier?: string;
  now?: Date;
  analysis?: BuildingAnalysis | null;
}): ReportModel {
  const { plan, scenario, result, findings, seed } = args;
  const status = overallStatus(result, findings);
  const names = exitLabels(plan);
  const total = result.totalPeople ?? 0;
  const isMap = !!result.mapStats;
  const T = (v: number) => (isMap ? `${(v / 3600).toFixed(1)} h` : `${f0(v)} s`);
  const R = (lo: number, hi: number) => (isMap ? `${fmtRange(lo / 3600, hi / 3600, 1)} h` : `${fmtRange(lo, hi, 0)} s`);
  const rows: ReportRow[] = [
    { label: '95th-percentile time to evacuate', value: `${T(result.p95)} (95% CI ${R(result.ci95P95Lower, result.ci95P95Upper)}) — ${fmtDuration(result.p95)}` },
    { label: 'Median time (P50)', value: `${T(result.p50)} (95% CI ${R(result.ci95P50Lower, result.ci95P50Upper)})` },
    ...(result.p05 !== undefined && Number.isFinite(result.p05) ? [{ label: 'Likely range across trials (5% to 95%)', value: R(result.p05, result.p95) }] : []),
    ...(result.t95People !== undefined && Number.isFinite(result.t95People) ? [{ label: '95% of the people are out by', value: T(result.t95People) }] : []),
    { label: 'Trials', value: String(result.runs) },
    { label: 'Mean ± standard deviation', value: `${T(result.mean)} ± ${T(result.stdDev)}` },
    { label: isMap ? 'Population at risk' : 'People modelled', value: total.toLocaleString('en-IN') },
    { label: 'Evacuated (mean per trial)', value: (result.evacuated / result.runs).toFixed(isMap ? 0 : 1) },
    { label: isMap ? 'Caught by the hazard on the way (mean per trial)' : 'Casualties (mean per trial)', value: (result.casualties / result.runs).toFixed(isMap ? 0 : 1) },
    ...(result.trapped !== undefined && result.notFinished !== undefined
      ? [
          { label: 'Trapped, no usable way out (mean per trial)', value: (result.trapped / result.runs).toFixed(1) },
          { label: `Not finished when the run stopped${result.timeLimitS ? ` at ${fmtDuration(result.timeLimitS)}` : ''} (mean per trial)`, value: (result.notFinished / result.runs).toFixed(1) },
        ]
      : [{ label: 'Not out at the time cap (mean per trial)', value: (result.remaining / result.runs).toFixed(isMap ? 0 : 1) }]),
    { label: 'Conservation check', value: result.conservationPass ? 'passed' : 'FAILED' },
  ];
  if (result.peakDensity !== undefined) rows.push({ label: 'Peak crowd density', value: `${result.peakDensity.toFixed(2)} persons/m²` });
  if (result.unreachable.length) {
    rows.push({ label: 'Unreachable', value: result.unreachable.map((id) => (plan ? peopleSources(plan) : []).find((c) => c.id === id)?.label ?? id).join(', ') });
  }
  const exits = Object.keys(result.exitLoads).map((id) => ({
    name: names[id] ?? id,
    share: `${Math.round((result.exitUtilisation[id] ?? 0) * 100)}%`,
    load: (result.exitLoads[id] ?? 0).toFixed(0),
    queue: fmtDuration(result.exitQueueTimes[id] ?? 0),
  }));
  return {
    title: isMap && scenario ? describeScenario(scenario) : plan?.name ?? 'Evacuation analysis',
    subtitle: isMap ? 'Regional evacuation analysis' : 'Building evacuation analysis',
    status,
    indicators: args.analysis?.indicators ?? [],
    rows,
    exits: isMap ? [] : exits,
    findings: findings.map((f, i) => ({ n: i + 1, severity: f.severity, category: f.category.replace(/_/g, ' '), message: f.message, recommendation: f.recommendation })),
    footer: {
      model: APP.modelVersion,
      seed,
      runs: result.runs,
      generated: (args.now ?? new Date()).toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
      dataTier: args.dataTier,
      version: APP.version,
    },
  };
}

/** Machine-readable export: the inputs and the numbers, no raw per-person arrays, with its integrity record (REP-04). */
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

export function reportJSON(args: { plan: Plan | null; scenario: MapScenario | null; result: SimulationResult; findings: Finding[]; model: ReportModel; insights?: InsightReport | null; now?: Date }): string {
  const { result } = args;
  const stored = reportSummary(result);
  const planFile = args.plan ? planFileText(args.plan) : undefined;
  return JSON.stringify(
    {
      app: APP.name,
      version: APP.version,
      engine: APP.modelVersion,
      generatedAt: (args.now ?? new Date()).toISOString(),
      plan: args.plan,
      planFile,
      scenario: args.scenario,
      summary: stored,
      status: args.model.status,
      indicators: args.model.indicators,
      insights: args.insights ? {
        headline: args.insights.headline,
        advice: args.insights.insights.map((i) => ({ id: i.id, title: i.title, text: i.text, action: i.points.todo, wordedBy: i.byModel ? WRITER.modelId : 'app' })),
        tried: args.insights.outcomes.map((o) => ({ change: o.label, secondsLater: Math.round(o.deltaS * 10) / 10, certain: o.sure, notOut: o.notOut, notOutBefore: o.notOutBefore })),
      } : undefined,
      findings: args.findings,
      footer: args.model.footer,
      integrity: args.plan && planFile ? integrityOf(planFile, args.plan, stored, result) : undefined,
    },
    null,
    2,
  );
}
