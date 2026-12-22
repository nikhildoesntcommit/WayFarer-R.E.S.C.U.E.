import { useMemo, useState } from 'react';
import type { BuildingAnalysis } from '../analysis/analyse';
import type { CurveGroup } from '../engine/curves';
import type { Plan, SimulationResult } from '../types';
import { downloadText } from '../utils/download';
import { LineBandChart, type LineSeries } from './charts';
import { ReplayPanel } from './ReplayPanel';
import { MapsPanel } from './MapsPanel';
import { resultTables, roomNames, seriesNames, tableCSV, type Table } from './tables';
import { tourEvent } from '../tour/tour';
import { Info } from '../help/Info';

export type Tab = 'time' | 'replay' | 'doors' | 'maps' | 'tables';
export const TABS: { id: Tab; label: string }[] = [
  { id: 'time', label: 'Over time' }, { id: 'replay', label: 'Replay' }, { id: 'doors', label: 'Doors' }, { id: 'maps', label: 'Maps' }, { id: 'tables', label: 'Tables' },
];
const GROUPS: { id: CurveGroup; label: string }[] = [
  { id: 'all', label: 'Everyone' }, { id: 'exit', label: 'By exit' }, { id: 'kind', label: 'By kind' }, { id: 'area', label: 'By area' }, { id: 'room', label: 'By room' },
];
const MAX_SERIES = 8;

/** The results workspace (RES-01 to RES-06, RES-11): the replay, the curves, the doors, the maps and every table. Buildings only. */
export function Workspace({ plan, result, analysis }: { plan: Plan; result: SimulationResult; analysis: BuildingAnalysis | null }) {
  const [tab, setTab] = useState<Tab>('time');
  return (
    <section className="panel workspace" aria-label="Look closer" data-testid="workspace">
      <h2>Look closer</h2>
      <div className="tabs-row">
        <div className="choice tabs" role="tablist" aria-label="Views">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`btn small ${tab === t.id ? 'active' : ''}`} onClick={() => { setTab(t.id); if (t.id === 'replay') tourEvent('replay'); }} data-testid={`tab-${t.id}`}>{t.label}</button>
          ))}
        </div>
        <Info topic={`results.tab.${tab}`} />
      </div>
      <div role="tabpanel">
        {tab === 'time' ? <OverTime plan={plan} result={result} analysis={analysis} /> : null}
        {tab === 'doors' ? <Doors result={result} analysis={analysis} /> : null}
        {tab === 'maps' ? <MapsPanel plan={plan} result={result} /> : null}
        {tab === 'replay' ? <ReplayPanel plan={plan} result={result} /> : null}
        {tab === 'tables' ? <Tables tables={resultTables(plan, result, analysis)} /> : null}
      </div>
    </section>
  );
}

/** Where the curves stop changing, plus a margin: the x range worth looking at. */
function activeSpan(result: SimulationResult): number {
  const c = result.curves!;
  const all = c.series[0]!;
  let last = 0;
  for (let b = 0; b < c.bins; b++) if (all.p95[b]! < all.p95[c.bins - 1]! - 1e-9 || all.p05[b]! < all.p05[c.bins - 1]! - 1e-9) last = b + 1;
  return Math.min(c.bins * c.binS, Math.max(10, (last + 2) * c.binS * 1.08));
}

function OverTime({ plan, result, analysis }: { plan: Plan; result: SimulationResult; analysis: BuildingAnalysis | null }) {
  const [group, setGroup] = useState<CurveGroup>('all');
  const [share, setShare] = useState(false);
  const c = result.curves;
  const name = seriesNames(plan, roomNames(analysis));
  if (!c) return <p className="muted">This result was made before curves were recorded. Run it again to see them.</p>;
  const present = GROUPS.filter((g) => c.series.some((s) => s.group === g.id));
  const chosen = c.series.filter((s) => s.group === group).sort((a, b) => b.meanTotal - a.meanTotal);
  const shown = chosen.slice(0, MAX_SERIES);
  const scale = (a: Float32Array, n: number) => (share ? Float32Array.from(a, (v) => (n > 0 ? (100 * v) / n : 0)) : a);
  const series: LineSeries[] = shown.map((s) => ({
    id: s.id, name: name(s.id),
    mid: scale(s.p50, s.meanTotal),
  }));
  return (
    <div>
      <div className="with-check"><div className="choice" role="group" aria-label="Which people">
        {present.map((g) => <button key={g.id} className={`btn small ${group === g.id ? 'active' : ''}`} onClick={() => setGroup(g.id)} data-testid={`curve-${g.id}`}>{g.label}</button>)}
        </div><label className="inline"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> as a share</label>
      </div>
      <LineBandChart
        title={`People out over time${group === 'all' ? '' : `, ${GROUPS.find((g) => g.id === group)!.label.toLowerCase()}`}`}
        series={series} binS={c.binS} xMaxS={activeSpan(result)} yLabel={share ? 'share out (%)' : 'people out'}
        testId="clearance-chart"
      />
      {chosen.length > MAX_SERIES ? <p className="muted chart-note">The {MAX_SERIES} largest are drawn; all {chosen.length} are in Tables.</p> : null}
    </div>
  );
}

function Doors({ result, analysis }: { result: SimulationResult; analysis: BuildingAnalysis | null }) {
  const c = result.curves;
  const labels = useMemo(() => new Map((analysis?.openings ?? []).map((o) => [o.doorId, o.label])), [analysis]);
  const doors = useMemo(() => (c ? [...c.doors].filter((d) => d.peak > 0).sort((a, b) => b.peak / Math.max(1e-9, b.capacity) - a.peak / Math.max(1e-9, a.capacity)) : []), [c]);
  const [pick, setPick] = useState<string | null>(null);
  if (!c || doors.length === 0) return <p className="muted">No door was used in this result.</p>;
  const door = doors.find((d) => d.id === pick) ?? doors[0]!;
  const nameOf = (id: string) => labels.get(id) ?? 'A door';
  return (
    <div>
      <label className="inline">Opening <select value={door.id} onChange={(e) => setPick(e.target.value)} data-testid="door-pick">
        {doors.map((d) => <option key={d.id} value={d.id}>{nameOf(d.id)} (peak {d.peak.toFixed(2)} of {d.capacity.toFixed(2)} people/s)</option>)}
      </select></label>
      <LineBandChart
        title={`Flow through ${nameOf(door.id)}`} series={[{ id: door.id, name: nameOf(door.id), mid: door.flow }]} binS={c.binS}
        xMaxS={activeSpan(result)} yLabel="people per second" yDigits={2}
        reference={{ value: door.capacity, label: `capacity ${door.capacity.toFixed(2)} /s (SFPE)` }} testId="door-chart"
      />
      <p className="muted chart-note">Where the line reaches the capacity line, a queue stands at this door.</p>
    </div>
  );
}

function Tables({ tables }: { tables: Table[] }) {
  return <div>{tables.map((t) => <SortableTable key={t.id} t={t} />)}</div>;
}

function SortableTable({ t }: { t: Table }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return t.rows;
    return [...t.rows].sort((a, b) => {
      const x = a[sort.key]; const y = b[sort.key];
      if (typeof x === 'number' && typeof y === 'number') return ((Number.isFinite(x) ? x : Infinity) - (Number.isFinite(y) ? y : Infinity)) * sort.dir;
      return String(x).localeCompare(String(y)) * sort.dir;
    });
  }, [t.rows, sort]);
  if (t.rows.length === 0) return null;
  return (
    <div className="table-block" data-testid={`table-${t.id}`}>
      <div className="table-head">
        <h3>{t.title}</h3>
        <button className="btn small" onClick={() => downloadText(`${t.id}.csv`, tableCSV(t), 'text/csv')} data-testid={`csv-${t.id}`}>CSV</button>
      </div>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              {t.columns.map((c, k) => (
                <th key={c.key} className={k > 0 ? 'n' : undefined} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button className="th-sort" onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === 1 ? -1 : 1 }))}>
                    {c.title}{c.unit ? <span className="unit"> {c.unit}</span> : null}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>{t.columns.map((c, k) => (k === 0 ? <th key={c.key} scope="row">{r[c.key]}</th> : <td key={c.key} className="n">{typeof r[c.key] === 'number' && !Number.isFinite(r[c.key] as number) ? '—' : r[c.key]}</td>))}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.note ? <p className="muted chart-note">{t.note}</p> : null}
    </div>
  );
}
