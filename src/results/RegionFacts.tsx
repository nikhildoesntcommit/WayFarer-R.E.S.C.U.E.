import { useEffect, useMemo, useState } from 'react';
import { analyseScenario } from '../engine/disaster/analyse';
import { IndiaMap } from '../map/IndiaMap';
import { loadIndiaData, type IndiaData } from '../map/data/loader';
import { buildOverlay } from '../map/overlay';
import { useApp } from '../store';
import type { MapAnalysis, SimulationResult } from '../types';
import { roundPeople } from '../utils/people';
import { Fact } from './facts';

const n = roundPeople;
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const hours = (s: number): string => `${(s / 3600).toFixed(1)} h`;
const pct = (v: number): string => `${(100 * Math.max(0, Math.min(1, v))).toFixed(2)}%`;

/** The hazard behind a regional result: kept from the run, or worked out again when the page is opened later. */
export function useRegion(on: boolean): { data: IndiaData | null; analysis: MapAnalysis | null } {
  const scenario = useApp((s) => s.scenario);
  const stored = useApp((s) => s.mapAnalysis);
  const [data, setData] = useState<IndiaData | null>(null);
  const [analysis, setAnalysis] = useState<MapAnalysis | null>(stored);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    void loadIndiaData().then((r) => {
      if (!alive || r.status !== 'ok') return;
      setData(r.data);
      if (stored || !scenario) return;
      const a = analyseScenario(scenario, r.data);
      if (a.status === 'ok') setAnalysis(a.data);
    });
    return () => { alive = false; };
  }, [on, stored, scenario]);
  return { data, analysis };
}

export function RegionMap({ data, analysis }: { data: IndiaData | null; analysis: MapAnalysis | null }) {
  const scenario = useApp((s) => s.scenario);
  const overlay = useMemo(() => (analysis && data ? buildOverlay(analysis, data.grid) : null), [analysis, data]);
  return (
    <Fact title="The area it hits" testId="map-results" className="fact-map">
      <div className="map-frame">
        {data ? <IndiaMap data={data} overlay={overlay} kind={scenario?.disasterKind} pin={scenario ? { lat: scenario.originLat, lon: scenario.originLon } : null} fitOverlay /> : <p className="muted map-wait">Loading the map…</p>}
      </div>
    </Fact>
  );
}

interface Bar { id: string; name: string; value: string; share: number; tone?: string; note?: string }
function Bars({ rows }: { rows: Bar[] }) {
  return (
    <ul className="b-rows">
      {rows.map((r) => (
        <li key={r.id}>
          <span className="t-name">{r.name}</span><span className="t-value">{r.value}</span>
          <span className="b-track" aria-hidden="true"><i className={r.tone} style={{ width: pct(r.share) }} /></span>
          {r.note ? <span className="d-sub muted">{r.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Where everybody who has to leave ends up. The rows add up to all of them. */
export function WhatBecomes({ result }: { result: SimulationResult }) {
  const ms = result.mapStats!;
  const runs = Math.max(1, result.runs);
  const leave = ms.mustLeave ?? (result.totalPeople ?? 0) + ms.unreachablePopulation;
  const near = ms.localSafe ?? 0, road = Math.max(0, result.evacuated / runs - near);
  const all: [string, string, number, string?][] = [
    ['road', 'Reach safety by road', road, 'good'], ['near', 'Find a sound building near home', near, 'good2'],
    ['stayed', 'Stay at home although it is not safe', ms.stayed ?? 0, 'bad'],
    ['caught', 'Set off too late, and are caught', result.casualties / runs, 'bad'], ['cut', 'Cut off, every road blocked', ms.cutOff ?? 0, 'bad'],
    ['noroad', 'No open road from the start', ms.unreachablePopulation, 'bad'], ['late', 'Still on the road after 72 hours', ms.unfinished ?? 0, 'bad'],
  ];
  const rows = all.filter(([, , v]) => v >= 1).map(([id, name, v, tone]): Bar => ({ id, name, value: n(v), share: leave > 0 ? v / leave : 0, tone }));
  return (
    <Fact title="What becomes of them" testId="m-fate" note={`Of the ${n(leave)} people who have to leave home.`}>
      <Bars rows={rows} />
    </Fact>
  );
}

export function Shelters({ result }: { result: SimulationResult }) {
  const ms = result.mapStats!;
  const used = ms.shelterLoads.filter((s) => s.load >= 1).sort((a, b) => b.load - a.load);
  const [all, setAll] = useState(false);
  if (!used.length) return <Fact title="Shelters" testId="m-shelters"><p className="muted">{ms.totalShelterCapacity ? 'Nobody reaches safety, so no shelter is used.' : 'There is no shelter on the map near here.'}</p></Fact>;
  const most = 7, shown = all ? used : used.slice(0, most);
  const max = Math.max(...used.map((s) => s.capacity));
  return (
    <Fact title="Shelters" testId="m-shelters" note={`${used.length === 1 ? 'One town takes' : `${used.length} towns take`} people in. Each bar is the room there is, filled as far as it is needed.`}>
      <ul className="b-rows">
        {shown.map((s) => {
          const share = s.load / Math.max(1, s.capacity);
          return (
            <li key={s.shelterId}>
              <span className="t-name">{s.name}</span><span className="t-value">{n(s.load)}{share >= 0.98 ? ', full' : ''}</span>
              <span className="b-track room" aria-hidden="true" style={{ width: `max(12px, ${pct(s.capacity / max)})` }}><i className={share >= 0.98 ? 'full' : ''} style={{ width: pct(share) }} /></span>
            </li>
          );
        })}
      </ul>
      {used.length > most ? <button className="btn small" onClick={() => setAll(!all)} aria-expanded={all}>{all ? 'Show fewer' : `Show all ${used.length}`}</button> : null}
    </Fact>
  );
}

export function Roads({ result }: { result: SimulationResult }) {
  const roads = result.mapStats!.edgeFlowShare.filter((r, i) => i === 0 || r.share >= 0.03).slice(0, 6);
  if (!roads.length) return null;
  return (
    <Fact title="Busiest roads" testId="m-roads" note="The share of the people on the move who use each one. A journey uses several.">
      <Bars rows={roads.map((r) => ({ id: r.edgeId, name: cap(r.label), value: `${Math.round(r.share * 100)}%`, share: r.share }))} />
    </Fact>
  );
}

export function RegionNumbers({ result, analysis: a }: { result: SimulationResult; analysis: MapAnalysis | null }) {
  const ms = result.mapStats!;
  const rows: [string, string, string?][] = [
    ...(a ? [['Area affected', `${n(a.areaKm2)} km²`], ['People living there', n(a.totalPopulation), 'affected-total']] as [string, string, string?][] : []),
    ...(a?.warningS ? [['Warning before the danger', hours(a.warningS)]] as [string, string][] : []),
    ...(ms.totalShelterCapacity !== undefined ? [['Shelter places outside the danger', n(ms.totalShelterCapacity)]] as [string, string][] : []),
    ...((ms.farFromShelter ?? 0) >= 1 ? [['Over 4 h of driving from a free place', n(ms.farFromShelter!)]] as [string, string][] : []),
    ...((ms.plannedOverflow ?? 0) >= 1 ? [['Find every shelter full', n(ms.plannedOverflow!)]] as [string, string][] : []),
    ...((ms.noRoadToShelter ?? 0) >= 1 ? [['Safe, but with no road to a shelter', n(ms.noRoadToShelter!)]] as [string, string][] : []),
  ];
  return (
    <Fact title="In numbers" testId="m-other">
      <dl className="facts">{rows.map(([k, v, id]) => <div key={k}><dt>{k}</dt><dd data-testid={id}>{v}</dd></div>)}</dl>
      <p className="muted chart-note">People who are hurt by the disaster itself, such as in a collapsing house, are not counted: this is about getting away.</p>
    </Fact>
  );
}
