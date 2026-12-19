import { MAP, RESPONSE_PRESETS } from '../constants';
import type { Finding, MapScenario, Plan, SimulationResult } from '../types';
import { fmtDuration } from './templates';
import { exitLabels } from './rules';

/**
 * A situation summary written from THIS run's numbers (no language model). Each sentence is chosen by a rule that tests
 * what actually limited the result, so two different rooms read differently, and each sentence states the figure it rests on.
 */
export interface Summary { headline: string; points: string[] }

const pct = (x: number) => `${Math.round(100 * x)}%`;
const fmt = (n: number) => Math.round(n).toLocaleString('en-IN');
/** small counts keep a decimal, so 0.1 people per trial is not rounded to a contradictory "0" */
const few = (n: number) => (n > 0 && n < 10 ? n.toFixed(1) : fmt(n));

export function situationSummary(result: SimulationResult, findings: Finding[], plan: Plan | null, scenario: MapScenario | null): Summary {
  return result.mapStats ? regional(result, findings, scenario) : building(result, plan);
}

function building(r: SimulationResult, plan: Plan | null): Summary {
  const total = r.totalPeople ?? 0;
  const per = (x: number) => x / Math.max(1, r.runs);
  const lost = per(r.casualties);
  const inside = per(r.remaining);
  const exits = Object.keys(r.exitLoads);
  const alarm = plan?.alarmTimeSeconds ?? 0;
  const resp = RESPONSE_PRESETS[plan?.response ?? 'typical'] ?? RESPONSE_PRESETS.typical;
  const reaction95 = r.timeSplit ? Math.max(0, r.timeSplit.react - alarm) : resp.median;
  const hasFire = !!plan?.hazards.some((h) => h.kind === 'fire_origin');
  const points: string[] = [];
  // people read "Exit B", never the internal identifier of the door
  const names = exitLabels(plan);
  const nameOf = (id: string) => names[id] ?? 'one exit';

  const times = `the last person is out after ${fmtDuration(r.p50)} in a middling run, and after ${fmtDuration(r.p95)} in a slow one (19 runs in 20 are quicker)`;
  const headline = r.casualties === 0 && r.remaining === 0
    ? `All ${fmt(total)} ${total === 1 ? 'person gets' : 'people get'} out: ${times}.`
    : per(r.evacuated) < 0.5
      ? `Nobody gets out: of ${fmt(total)} people, on average ${few(lost)} are lost and ${few(inside)} are still inside.`
      : `Of ${fmt(total)} people, on average ${few(lost)} are lost and ${few(inside)} are still inside. For the rest, ${times}.`;

  // what limits the time: reaction, queue, or distance?
  const waits = exits.map((id) => ({ id, w: r.exitQueueTimes[id] ?? 0, share: r.exitUtilisation[id] ?? 0 }));
  const worst = waits.sort((a, b) => b.w - a.w)[0];
  const walking = r.timeSplit?.free ?? 0;
  if (worst && worst.w >= 0.25 * r.p95) {
    points.push(`Queues set the time. People wait about ${fmtDuration(worst.w)} on average at ${nameOf(worst.id)}. A wider or second exit helps more than a faster alarm.`);
  } else if (r.p50 > 0 && alarm + reaction95 >= 0.5 * r.p50) {
    points.push(`Reaction sets the time. About ${fmtDuration(alarm + reaction95)} pass before people move, and walking takes about ${fmtDuration(walking)}. A drill saves more here than a wider door.`);
  } else if (walking > 0) {
    points.push(`Distance and queues share the time. An average person walks for ${fmtDuration(walking)} and is held up for ${fmtDuration(r.timeSplit?.delayed ?? 0)}.`);
  }
  // balance between exits
  if (exits.length >= 2) {
    const loads = exits.map((id) => ({ id, s: r.exitUtilisation[id] ?? 0 })).sort((a, b) => b.s - a.s);
    if (loads[0]!.s > 0.75) points.push(`${pct(loads[0]!.s)} of people leave by ${nameOf(loads[0]!.id)}, so the other exits are barely used.`);
    else points.push(`The ${exits.length} exits share the crowd fairly evenly; the busiest takes ${pct(loads[0]!.s)}.`);
  } else if (exits.length === 1) {
    points.push('There is only one way out. If it is blocked, nobody can leave.');
  }
  if (hasFire) {
    if (r.casualties > 0) points.push(`Smoke or heat overcomes ${few(lost)} people in an average run.`);
    else points.push('Everyone is out before the fire can harm them, in every run.');
  }
  return { headline, points };
}

function regional(r: SimulationResult, findings: Finding[], s: MapScenario | null): Summary {
  const ms = r.mapStats!;
  const total = r.totalPeople ?? 0;
  const per = (x: number) => x / Math.max(1, r.runs);
  const gotOut = per(r.evacuated);
  const caught = per(r.casualties);
  const points: string[] = [];
  const kind = s?.disasterKind ?? 'cyclone';
  const lead = kind === 'cyclone' ? (s?.leadHours ?? MAP.cyclone.leadHoursDefault) : undefined;
  const p95h = r.p95 / 3600;
  const headline = `${fmt(total)} people are ordered or forced out; on average ${fmt(gotOut)} reach safety, ${fmt(caught)} (${pct(caught / Math.max(1, total))}) are caught by the hazard on the road, and the last evacuees arrive about ${p95h.toFixed(1)} h after the alert.`;
  if (lead !== undefined) {
    if (p95h > lead) points.push(`The evacuation needs about ${p95h.toFixed(1)} h but there is only ${lead} h of warning: the shortfall is what exposes people. The cheapest remedy is an earlier order, not more shelters.`);
    else points.push(`The evacuation (${p95h.toFixed(1)} h) finishes inside the ${lead} h warning, so people caught on the road are those who left late or sit on a congested route.`);
  }
  if (ms.edgeFlowShare[0] && ms.edgeFlowShare[0].share > 0.2) points.push(`One road carries ${pct(ms.edgeFlowShare[0].share)} of all evacuees (${ms.edgeFlowShare[0].label}). Staggering departures or opening a parallel route would relieve it.`);
  if (ms.plannedOverflow !== undefined && ms.plannedOverflow > 0) {
    const cap = ms.totalShelterCapacity ?? 0;
    points.push(`Formal shelters cover ${pct(Math.min(1, cap / Math.max(1, gotOut + ms.plannedOverflow)))} of the evacuees: about ${fmt(ms.plannedOverflow)} reach safety but find no bed within range and need school, community or temporary shelter.`);
  }
  if (ms.unreachablePopulation > 0) points.push(`About ${fmt(ms.unreachablePopulation)} people have no road route out in this data: they need a separate plan (boats, helicopters, shelter in place).`);
  if (ms.floodTimingGapMin !== undefined && ms.floodTimingGapMin > 0) points.push(`The flood closes the first evacuation road about ${Math.round(ms.floodTimingGapMin)} minutes before 90% have escaped.`);
  const top = findings.filter((f) => f.severity === 'critical')[0];
  if (top) points.push(`Most important finding: ${top.recommendation}`);
  return { headline, points };
}
