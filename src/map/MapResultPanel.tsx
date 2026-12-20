import { useEffect, useMemo, useState } from 'react';
import { IndiaMap } from './IndiaMap';
import { loadIndiaData, type IndiaData } from './data/loader';
import { buildOverlay } from './overlay';
import { analyseScenario } from '../engine/disaster/analyse';
import { useApp } from '../store';
import type { MapAnalysis, SimulationResult } from '../types';

const fmt = (n: number) => Math.round(n).toLocaleString('en-IN');

export function MapResultPanel({ result }: { result: SimulationResult }) {
  const scenario = useApp((s) => s.scenario);
  const stored = useApp((s) => s.mapAnalysis);
  const [data, setData] = useState<IndiaData | null>(null);
  const [analysis, setAnalysis] = useState<MapAnalysis | null>(stored);

  useEffect(() => {
    let alive = true;
    void loadIndiaData().then((r) => {
      if (!alive || r.status !== 'ok') return;
      setData(r.data);
      if (!stored && scenario) {
        const a = analyseScenario(scenario, r.data);
        if (a.status === 'ok') setAnalysis(a.data);
      }
    });
    return () => {
      alive = false;
    };
  }, [stored, scenario]);

  const overlay = useMemo(() => (analysis && data ? buildOverlay(analysis, data.grid) : null), [analysis, data]);
  const ms = result.mapStats;
  if (!ms) return null;
  return (
    <div className="panel" data-testid="map-results">
      <h3>Affected area</h3>
      <div style={{ height: 340, border: '1px solid var(--rule)', borderRadius: 6, overflow: 'hidden' }}>
        {data ? <IndiaMap data={data} overlay={overlay} kind={scenario?.disasterKind} pin={scenario ? { lat: scenario.originLat, lon: scenario.originLon } : null} fitOverlay /> : <p className="muted" style={{ padding: 12 }}>Loading map…</p>}
      </div>
      {overlay ? <div className="legend" style={{ marginTop: 6 }}><span className="label">{overlay.legend.title}</span>{overlay.legend.items.map((i) => <span key={i.label}><i style={{ background: i.colour }} />{i.label}</span>)}</div> : null}
      <dl className="facts">
        {analysis && analysis.evacPopulation !== undefined ? <><div><dt>People in the affected area</dt><dd>{fmt(analysis.totalPopulation)}</dd></div><div><dt>Have to leave</dt><dd>{fmt(analysis.evacPopulation)}</dd></div></> : null}
        {ms.unreachablePopulation > 0 ? <div><dt>No road out (not counted in the times)</dt><dd className="danger">{fmt(ms.unreachablePopulation)}</dd></div> : null}
        {ms.totalShelterCapacity !== undefined ? <div><dt>Shelter places outside the danger</dt><dd>{fmt(ms.totalShelterCapacity)}</dd></div> : null}
        {(ms.plannedOverflow ?? 0) > 0 ? <div><dt>Reach safety but find no shelter place</dt><dd className="danger">{fmt(ms.plannedOverflow ?? 0)}</dd></div> : null}
      </dl>
      <h3 style={{ marginTop: 10 }}>Shelters used</h3>
      <table className="data">
        <thead><tr><th>Shelter</th><th className="n">People</th><th className="n">Room for</th><th className="n">Full</th></tr></thead>
        <tbody>
          {ms.shelterLoads.filter((s) => s.load > 0).sort((a, b) => b.load - a.load).slice(0, 10).map((s) => (
            <tr key={s.shelterId}>
              <td>{s.name}</td>
              <td className="n">{fmt(s.load)}</td>
              <td className="n">{fmt(s.capacity)}</td>
              <td className={`n ${s.load > s.capacity ? 'danger' : ''}`}>{Math.round((s.load / Math.max(1, s.capacity)) * 100)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {ms.edgeFlowShare.length > 0 ? (
        <>
          <h3 style={{ marginTop: 10 }}>Busiest roads</h3>
          <table className="data">
            <tbody>
              {ms.edgeFlowShare.slice(0, 6).map((e) => (
                <tr key={e.edgeId}><td>{e.label}</td><td className="n">{Math.round(e.share * 100)}% of evacuees</td></tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  );
}
