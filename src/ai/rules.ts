import { analyseBuilding } from '../analysis/analyse';
import { FINDINGS, MAP } from '../constants';
import { hav } from '../engine/disaster/geo';
import type { Finding, MapScenario, Plan, SimulationResult } from '../types';
import { templates } from './templates';

/** "Exit A", "Exit B", ... in plan order. */
export function exitLabels(plan: Plan | null): Record<string, string> {
  const out: Record<string, string> = {};
  (plan?.doors ?? []).filter((d) => d.isExit).forEach((d, i) => { out[d.id] = `Exit ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`; });
  return out;
}

export function generateFindings(result: SimulationResult, plan: Plan | null, scenario: MapScenario | null): Finding[] {
  const out: Finding[] = [];
  if (!result.conservationPass) {
    const expected = (result.totalPeople ?? 0) * result.runs;
    out.push({
      id: 'conservation_failure', severity: 'critical', category: 'bottleneck',
      evidence: { evacuated: result.evacuated, casualties: result.casualties, remaining: result.remaining, expected },
      ...templates.conservation_failure({ evacuated: result.evacuated, casualties: result.casualties, remaining: result.remaining, expected }),
    });
  }
  if (scenario || result.mapStats) return [...out, ...mapFindings(result, scenario)];
  if (!plan) return out;
  // buildings: findings come from the analysis of what was measured (ANL-04), not from a table of thresholds
  return analyseBuilding(plan, result).findings;
}

// ---------------------------------------------------------------------------------------------
// Regions
// ---------------------------------------------------------------------------------------------
function mapFindings(result: SimulationResult, scenario: MapScenario | null): Finding[] {
  const out: Finding[] = [];
  const ms = result.mapStats;
  if (!ms) return out;
  const totalPop = result.totalPeople ?? 0;

  for (const e of ms.edgeFlowShare) {
    if (e.share > FINDINGS.roadBottleneckShare) {
      const evidence = { edgeId: e.edgeId, label: e.label, share: e.share };
      out.push({ id: `road_bottleneck_${e.edgeId}`, severity: 'critical', category: 'road_bottleneck', evidence, ...templates.road_bottleneck(evidence) });
    }
  }
  // a regional run can overload hundreds of shelters; the report lists the five worst, not all of them
  const over = ms.shelterLoads
    .filter((s) => s.capacity > 0 && s.load / s.capacity > FINDINGS.shelterOverloadRatio)
    .sort((a, b) => b.load - b.capacity - (a.load - a.capacity))
    .slice(0, 5);
  const spare = ms.shelterLoads.filter((s) => s.load < s.capacity).sort((a, b) => (b.capacity - b.load) - (a.capacity - a.load));
  for (const s of over) {
    // the alternative must be genuinely nearby (within the alternate range), nearest first
    const alt = spare
      .filter((x) => x.shelterId !== s.shelterId && x.lat !== undefined && s.lat !== undefined && hav(x.lat, x.lon!, s.lat, s.lon!) <= MAP.evac.alternateRangeKm)
      .sort((a, b) => hav(a.lat!, a.lon!, s.lat!, s.lon!) - hav(b.lat!, b.lon!, s.lat!, s.lon!))[0];
    const excess = s.load - s.capacity;
    const evidence = { shelterId: s.shelterId, shelterName: s.name, load: s.load, capacity: s.capacity, ratio: s.load / s.capacity, excess, alternateId: alt?.shelterId, alternateName: alt?.name };
    out.push({
      id: `shelter_overload_${s.shelterId}`, severity: 'critical', category: 'shelter_overload', evidence, ...templates.shelter_overload(evidence),
      action: alt ? { kind: 'reassign_shelter', fromShelterId: s.shelterId, toShelterId: alt.shelterId, people: Math.round(Math.min(excess, alt.capacity - alt.load)) } : undefined,
    });
  }
  if (over.length > 0) {
    const unused = ms.shelterLoads
      .filter((s) => s.capacity > 0 && s.load / s.capacity < FINDINGS.shelterUnderusedRatio && over.some((o) => o.lat !== undefined && s.lat !== undefined && hav(o.lat, o.lon!, s.lat, s.lon!) <= MAP.evac.alternateRangeKm))
      .sort((a, b) => b.capacity - b.load - (a.capacity - a.load))
      .slice(0, 3);
    for (const s of unused) {
      {
        const evidence = { shelterId: s.shelterId, shelterName: s.name, load: s.load, capacity: s.capacity, ratio: s.load / s.capacity };
        out.push({ id: `shelter_underused_${s.shelterId}`, severity: 'warning', category: 'shelter_overload', evidence, ...templates.shelter_underused(evidence) });
      }
    }
  }
  if (ms.floodTimingGapMin !== undefined && ms.floodTimingGapMin > 0) {
    const evidence = { gapMin: ms.floodTimingGapMin, region: ms.floodRegion ?? 'the affected area', population: totalPop, disaster: scenario?.disasterKind };
    out.push({ id: 'flood_timing', severity: 'critical', category: 'road_bottleneck', evidence, ...templates.flood_timing(evidence) });
  }
  if (ms.unreachablePopulation > 0) {
    const evidence = { population: ms.unreachablePopulation, share: totalPop > 0 ? ms.unreachablePopulation / (totalPop + ms.unreachablePopulation) : 1 };
    out.push({ id: 'unreachable_population', severity: 'critical', category: 'unreachable', evidence, ...templates.unreachable_population(evidence) });
  }
  return out;
}
