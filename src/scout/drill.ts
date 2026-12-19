import { DOOR } from '../constants';

/**
 * A timed drill measured by S.C.O.U.T. at one doorway: the alarm is started in the app, people walk out through the
 * counted door, and every "out" the device reports is a measurement. This turns a classroom drill into data that can be
 * set beside the model: how long the first person took to start moving, how fast people actually passed the door, and
 * whether the door ever reached the SFPE capacity the simulator assumes (about 1.3 people per second per metre of
 * usable width).
 */

export interface DrillInput {
  /** when the alarm was started, ms (same clock as the times below) */
  startMs: number;
  /** when each person passed out through the door, ms */
  exitTimesMs: number[];
  /** people inside when the alarm started (from the live count) */
  occupantsAtStart: number;
  /** clear width of the counted door, metres */
  doorWidthM: number;
  /** length of the window used for the peak flow, seconds */
  windowS?: number;
}

export interface DrillResult {
  people: number;
  /** still counted inside at the end (people at start minus people out; never below 0) */
  leftInside: number;
  /** time from the alarm to the first person out, s: mostly reaction time plus the walk to the door */
  firstOutS: number | null;
  /** time from the alarm to the last person out, s */
  lastOutS: number | null;
  /** people per second between the first and the last person out */
  meanFlowPps: number | null;
  /** the busiest stretch of `windowS` seconds, people per second */
  peakFlowPps: number | null;
  /** peak flow per metre of usable width (width less 0.15 m each side), persons/(m·s) */
  peakSpecificFlow: number | null;
  /** what the simulator assumes the door can pass, persons/s */
  modelDoorPps: number;
  /** peak flow as a share of the model's door capacity (1 = the door was used at its assumed limit) */
  doorUse: number | null;
  /** seconds the door alone would need for everyone, at the model's capacity */
  modelDoorOnlyS: number;
  /** cumulative curve for charting: [seconds after alarm, people out so far] */
  curve: [number, number][];
}

export const usableWidth = (w: number) => Math.max(0, w - 2 * DOOR.boundaryLayerPerSide);

export function analyseDrill(d: DrillInput): DrillResult {
  const windowS = d.windowS ?? 10;
  const t = d.exitTimesMs.filter((x) => Number.isFinite(x) && x >= d.startMs).map((x) => (x - d.startMs) / 1000).sort((a, b) => a - b);
  const n = t.length;
  const wEff = usableWidth(d.doorWidthM);
  const modelDoorPps = wEff * DOOR.specificFlowDefault;
  const firstOutS = n ? t[0]! : null;
  const lastOutS = n ? t[n - 1]! : null;
  const meanFlowPps = n >= 2 && t[n - 1]! > t[0]! ? (n - 1) / (t[n - 1]! - t[0]!) : null;
  // peak: the most people in any window of windowS seconds that starts at a passing (two-pointer sweep)
  let peak = 0;
  for (let i = 0, j = 0; i < n; i++) {
    while (j < n && t[j]! < t[i]! + windowS) j++;
    peak = Math.max(peak, j - i);
  }
  const span = n >= 2 ? Math.min(windowS, Math.max(t[n - 1]! - t[0]!, 1)) : windowS;
  const peakFlowPps = n >= 2 ? peak / span : null;
  const peakSpecificFlow = peakFlowPps !== null && wEff > 0 ? peakFlowPps / wEff : null;
  const curve: [number, number][] = [[0, 0], ...t.map((s, k) => [s, k + 1] as [number, number])];
  return {
    people: n,
    leftInside: Math.max(0, d.occupantsAtStart - n),
    firstOutS,
    lastOutS,
    meanFlowPps,
    peakFlowPps,
    peakSpecificFlow,
    modelDoorPps,
    doorUse: peakFlowPps !== null && modelDoorPps > 0 ? peakFlowPps / modelDoorPps : null,
    modelDoorOnlyS: modelDoorPps > 0 ? Math.max(n, d.occupantsAtStart) / modelDoorPps : Infinity,
    curve,
  };
}

/** The drill as a CSV file: one row per person out, then a summary. */
export function drillCsv(d: DrillInput, r: DrillResult, label: string): string {
  const rows = ['person,seconds_after_alarm'];
  r.curve.slice(1).forEach(([s, k]) => rows.push(`${k},${s.toFixed(2)}`));
  const f = (v: number | null, dp = 2) => (v === null ? '' : v.toFixed(dp));
  rows.push('');
  rows.push(`drill,${JSON.stringify(label)}`);
  rows.push(`alarm_started,${new Date(d.startMs).toISOString()}`);
  rows.push(`people_at_start,${d.occupantsAtStart}`);
  rows.push(`people_out,${r.people}`);
  rows.push(`door_width_m,${d.doorWidthM}`);
  rows.push(`first_out_s,${f(r.firstOutS)}`);
  rows.push(`last_out_s,${f(r.lastOutS)}`);
  rows.push(`mean_flow_pps,${f(r.meanFlowPps)}`);
  rows.push(`peak_flow_pps,${f(r.peakFlowPps)}`);
  rows.push(`peak_specific_flow_ppms,${f(r.peakSpecificFlow)}`);
  rows.push(`model_door_capacity_pps,${f(r.modelDoorPps)}`);
  return rows.join('\n') + '\n';
}
